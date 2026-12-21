"""Anonymous, bounded assistant API, all uploads remain request-scoped."""
from collections import defaultdict, deque
import base64
import gzip
import io
import json
from pathlib import Path
import tempfile
import threading
import time
import zlib
from urllib.parse import urlsplit

from flask import Blueprint, current_app, jsonify, request, g, send_file

from ..services import assistant
from ..services import assistant_files
from shared.tabular import PredictionError

assistant_api = Blueprint('assistant_v1', __name__, url_prefix='/api/v1/assistant')
BUSY = threading.BoundedSemaphore(2)
RATE_LOCK = threading.Lock()
RATES = defaultdict(deque)


@assistant_api.after_request
def private_response(response):
    response.headers['Cache-Control'] = 'no-store'
    return response


@assistant_api.errorhandler(PredictionError)
def failed(error):
    diagnostics = getattr(g, 'assistant_diagnostics', {})
    now = time.monotonic()
    metrics = {key: diagnostics[key] for key in ('model', 'phase', 'input_chars', 'dxf_ms', 'retrieval_ms', 'model_ms') if key in diagnostics}
    metrics.update(error_code=error.code, request_id=g.request_id,
                   total_ms=round((now - getattr(g, 'assistant_started', now)) * 1000, 1),
                   phase_ms=round((now - diagnostics.get('phase_started', now)) * 1000, 1))
    current_app.logger.info('assistant_request_failed %s', json.dumps(metrics, separators=(',', ':')))
    return jsonify(error={'code': error.code, 'message': str(error)}, request_id=g.request_id,
                   resource_cache=cached_references()), error.status


def cached_references():
    age = max(0, time.monotonic() - getattr(g, 'assistant_refs_at', time.monotonic()))
    return [{**ref, 'expires_in': max(0, int(ref['expires_in'] - age))}
            for ref in getattr(g, 'assistant_refs', [])]


@assistant_api.before_request
def limits():
    request.max_content_length = 20 * 1024 * 1024
    if request.method != 'POST':
        return
    if not current_app.config['ASSISTANT_ENABLED']:
        raise PredictionError('ASSISTANT_DISABLED', 'Chatbot chưa được bật trên máy chủ', 503)
    if current_app.config.get('ASSISTANT_ROLE') == 'worker':
        return
    origin = request.headers.get('Origin')
    if request.headers.get('Sec-Fetch-Site') == 'cross-site' or (origin and urlsplit(origin).netloc != request.host):
        raise PredictionError('ORIGIN_NOT_ALLOWED', 'Gửi yêu cầu từ cùng website', 403)
    if origin and urlsplit(origin).scheme != request.scheme:
        raise PredictionError('ORIGIN_NOT_ALLOWED', 'Gửi yêu cầu từ cùng website', 403)
    with RATE_LOCK:
        now = time.monotonic()
        if len(RATES) > 2048:
            RATES.clear()
        visits = RATES[request.remote_addr]
        while visits and visits[0] < now - 60:
            visits.popleft()
        if len(visits) >= 6:
            raise PredictionError('RATE_LIMITED', 'Đã đạt giới hạn 6 yêu cầu mỗi phút, hãy chờ một chút', 429)
        visits.append(now)


@assistant_api.get('/status')
def status():
    from ..services.ai_settings import load, is_argon, argon_availability, COOKIE_MESSAGE, supported_efforts, model_revision
    settings = load(current_app.config)
    modes = {'fast': settings['llm']} if settings.get('llm') else settings['models']
    needs_local_argon = any(row['provider'] == 'gemini' and is_argon(row['model']) for row in modes.values())
    availability = argon_availability(current_app.config) if current_app.config['ASSISTANT_ENABLED'] and needs_local_argon else 'unknown'
    return jsonify(data={'enabled': current_app.config['ASSISTANT_ENABLED'],
                         'single_model': bool(settings.get('llm')),
                         'modes': [{'id': key, 'label': modes[key]['label'], 'requires_passcode': key == 'smart' or is_argon(modes[key]['model']),
                                    'efforts': supported_efforts(modes[key]),
                                    'model_revision': model_revision(modes[key]),
                                    'availability': availability if modes[key]['provider'] == 'gemini' and is_argon(modes[key]['model']) else 'ready',
                                    'message': COOKIE_MESSAGE if availability == 'cookie_required' and modes[key]['provider'] == 'gemini' and is_argon(modes[key]['model']) else ''}
                                   for key in modes],
                         'retrieval': 'qdrant_keyword',
                         'features': ['dxf_references', 'dxf_gzip', 'full_csv'],
                         'model': current_app.config['ASSISTANT_MODEL'], 'apply': 'preview_required',
                         'service': current_app.config.get('ASSISTANT_ROLE', 'web'),
                         'collection': current_app.config.get('ASSISTANT_QDRANT_COLLECTION')
                         if current_app.config.get('ASSISTANT_QDRANT_URL') else None})


def uploaded(name, extension, limit):
    files = request.files.getlist(name)
    if not files:
        return b''
    if len(files) != 1 or Path(files[0].filename or '').suffix.lower() != extension:
        raise PredictionError('INVALID_ATTACHMENT', f'Chỉ nhận một file {extension} cho {name}', 400)
    content = files[0].read(limit + 1)
    if not content or len(content) > limit:
        raise PredictionError('ATTACHMENT_TOO_LARGE', f'File {name} rỗng hoặc vượt giới hạn dung lượng', 413)
    return content


@assistant_api.post('/<action>')
def execute(action):
    g.assistant_started = time.monotonic()
    g.assistant_diagnostics = {}
    if action not in ('preview', 'apply', 'export', 'authorize'):
        raise PredictionError('UNKNOWN_ACTION', 'Thao tác chưa được hỗ trợ', 404)
    if action == 'preview' and request.headers.get('Prefer') == 'respond-async' and not getattr(g, 'assistant_job', False):
        from ..services import assistant_jobs
        application = current_app._get_current_object()
        content = request.get_data()
        content_type = request.content_type
        request_id = g.request_id
        def work():
            with application.test_request_context('/api/v1/assistant/preview', method='POST', data=content, content_type=content_type):
                g.assistant_job = True
                g.request_id = request_id
                try:
                    response = application.make_response(execute('preview'))
                except PredictionError as error:
                    response = application.make_response(failed(error))
                except Exception:
                    application.logger.exception('Assistant background preview failed')
                    return {'error': {'code': 'AI_ERROR', 'message': 'Service AI không thể xử lý yêu cầu'}}, 500
                return response.get_json(), response.status_code
        identifier = assistant_jobs.submit(work)
        return jsonify(data={'job_id': identifier, 'state': 'pending'}), 202
    if action == 'authorize':
        from ..services.ai_settings import model_config, authorize_pro
        config = model_config(current_app.config, request.form.get('mode', 'smart'))
        config['ASSISTANT_REQUIRE_PASSCODE'] = True
        authorize_pro(config, request.form.get('passcode', ''))
        return jsonify(data={'authorized': True})
    if set(request.files) - {'dxf', 'csv'}:
        raise PredictionError('INVALID_ATTACHMENT', 'Chỉ gửi DXF và CSV đã chọn', 400)
    options = request.form.to_dict()
    scope = options.get('scope', 'legacy')
    if (options.get('inspector') == 'true' or options.get('compact') == 'true') and (scope != 'map' or request.files or options.get('resource_ids', '[]') != '[]'):
        raise PredictionError('INVALID_CONTEXT', 'Chỉ gửi thông số layer hoặc hội thoại, không gửi file', 400)
    if scope not in ('legacy', 'map', 'prediction'):
        raise PredictionError('INVALID_CONTEXT', 'Tab dữ liệu không hợp lệ', 400)
    resources = []
    if scope == 'map':
        files = request.files.getlist('dxf')
        try:
            if len(options.get('resource_ids', '[]')) > 4096 or len(options.get('resource_tokens', '')) > 24576:
                raise ValueError()
            ids = json.loads(options.get('resource_ids', '[]'))
            if not isinstance(ids, list) or not (0 if action == 'preview' else 1) <= len(ids) <= 5:
                raise ValueError()
            refs = json.loads(options['resource_tokens']) if 'resource_tokens' in options else [None] * len(ids)
            if len(options.get('resource_encodings', '')) > 256:
                raise ValueError()
            encodings = json.loads(options['resource_encodings']) if 'resource_encodings' in options else ['identity'] * len(ids)
            if (not isinstance(refs, list) or len(refs) != len(ids) or len(set(ids)) != len(ids)
                    or len(files) != sum(ref is None for ref in refs)
                    or not isinstance(encodings, list) or len(encodings) != len(ids)
                    or any(encoding not in ('identity', 'gzip') for encoding in encodings)):
                raise ValueError()
            uploads = iter(files)
            for source_id, ref, encoding in zip(ids, refs, encodings):
                if not isinstance(source_id, str) or not 1 <= len(source_id) <= 100:
                    raise ValueError()
                if ref is not None:
                    if not isinstance(ref, str) or len(ref) > 4096 or encoding != 'identity':
                        raise ValueError()
                    resources.append(assistant_files.resolve(ref, source_id, current_app.config))
                    continue
                item = next(uploads)
                if Path(item.filename or '').suffix.lower() != '.dxf':
                    raise ValueError()
                content = item.read(assistant.MAX_FILE + 1)
                if encoding == 'gzip' and len(content) <= assistant.MAX_FILE:
                    try:
                        with gzip.GzipFile(fileobj=io.BytesIO(content)) as stream:
                            content = stream.read(assistant.MAX_FILE + 1)
                    except (OSError, EOFError, zlib.error):
                        raise ValueError('Invalid compressed DXF') from None
                if not content or len(content) > assistant.MAX_FILE:
                    raise ValueError()
                resources.append({'id': source_id, 'name': Path(item.filename).name, 'data': content})
        except PredictionError:
            raise
        except (ValueError, TypeError):
            raise PredictionError('MAP_RESOURCE_REQUIRED', 'Cần từ 1 đến 5 DXF đã nạp và bật trên bản đồ, tối đa 12 MB mỗi file', 400) from None
        if request.files.getlist('csv'):
            raise PredictionError('INVALID_CONTEXT', 'Tab bản đồ chỉ dùng DXF đang hiển thị', 400)
        dxf = assistant.resource_bytes(resources)
        csv = b''
    else:
        dxf = uploaded('dxf', '.dxf', assistant.MAX_FILE)
        csv = uploaded('csv', '.csv', 5 * 1024 * 1024)
        if scope == 'prediction' and dxf:
            raise PredictionError('INVALID_CONTEXT', 'Tab dự đoán chỉ dùng bảng CSV', 400)
    if action == 'preview':
        if not 1 <= len(options.get('message', '').strip()) <= 4000:
            raise PredictionError('MESSAGE_REQUIRED', 'Nhập yêu cầu từ 1 đến 4000 ký tự', 400)
        try:
            options['history'] = json.loads(options.get('history', '[]'))
            if not isinstance(options['history'], list) or len(options['history']) > 20:
                raise ValueError()
        except (ValueError, TypeError):
            raise PredictionError('INVALID_CONTEXT', 'Hội thoại không hợp lệ', 400)
        if len(options.get('layer', '')) > 100 or len(options.get('history', [])) > 20:
            raise PredictionError('INVALID_CONTEXT', 'Ngữ cảnh vượt giới hạn', 400)
    if not BUSY.acquire(blocking=False):
        raise PredictionError('ASSISTANT_BUSY', 'Chatbot đang xử lý một yêu cầu, hãy thử lại sau', 429)
    try:
        g.assistant_refs_at = time.monotonic()
        g.assistant_refs = []
        for resource in resources:
            try:
                reference = resource.get('cache') or assistant_files.store(resource, current_app.config)
                if reference:
                    g.assistant_refs.append(reference)
            except OSError:
                pass  # Upload reuse must not depend on the model completing successfully.
        with tempfile.TemporaryDirectory(prefix='map-assistant-') as folder:
            path = Path(folder) / 'drawing.dxf'
            if resources:
                for index, resource in enumerate(resources):
                    resource['path'] = Path(folder) / f'drawing-{index}.dxf'
                    resource['path'].write_bytes(resource['data'])
            elif dxf:
                path.write_bytes(dxf)
            try:
                if action == 'preview':
                    config = {**current_app.config, 'ASSISTANT_DIAGNOSTICS': g.assistant_diagnostics}
                    result = assistant.preview(path, dxf, csv, options, config, resources=resources)
                else:
                    result = assistant.apply(path, dxf, csv, options.get('token', ''), current_app.config, resources=resources)
            except (ValueError, assistant.ezdxf.DXFError) as error:
                if isinstance(error, PredictionError):
                    raise
                raise PredictionError('INVALID_DRAWING', 'DXF hoặc đề xuất không hợp lệ, dữ liệu chưa thay đổi') from error
        if resources:
            result['resource_cache'] = cached_references()
        current_app.logger.info('assistant_request %s', json.dumps({
            'request_id': g.request_id, 'action': action,
            'dxf_bytes': sum(len(resource['data']) for resource in resources) if resources else len(dxf),
            'transport_bytes': request.content_length,
            'cached_files': sum('cache' in resource for resource in resources),
            'timings': result.get('timings', {})}, separators=(',', ':')))
        if action == 'export':
            if resources:
                raise PredictionError('INVALID_CONTEXT', 'Xuất từng DXF đã duyệt trong dự án', 400)
            if not result['dxf']:
                raise PredictionError('NO_DXF_CHANGES', 'Bản xem trước chưa có thay đổi DXF để xuất', 400)
            name = Path(request.files['dxf'].filename).stem + '_edited.dxf'
            return send_file(io.BytesIO(base64.b64decode(result['dxf'])), mimetype='application/dxf',
                             as_attachment=True, download_name=name, max_age=0)
        return jsonify(data=result)
    finally:
        BUSY.release()


@assistant_api.get('/jobs/<identifier>')
def poll_job(identifier):
    from ..services.assistant_jobs import poll
    payload, status = poll(identifier)
    return jsonify(payload), status
