"""OpenCode model discovery and private configuration for single-model providers."""
import json
import os
from pathlib import Path
import tempfile
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener

from shared.tabular import PredictionError

BASE = 'https://opencode.ai/zen/v1'
GROQ_BASE = 'https://api.groq.com/openai/v1'
GROQ_MODELS = [{'id': 'openai/gpt-oss-20b', 'name': 'GPT-OSS 20B'}]


def free_models(key):
    request = Request(BASE + '/models', headers={'Authorization': 'Bearer ' + key, 'User-Agent': 'GeoPlanAI/1.0'})
    try:
        with build_opener(ProxyHandler({})).open(request, timeout=20) as response:
            data = json.load(response)
    except (HTTPError, OSError, ValueError):
        raise PredictionError('OPENCODE_CATALOG_UNAVAILABLE', 'Chưa tải được danh sách model OpenCode, kiểm tra API key và thử lại', 503) from None
    models = []
    for row in data.get('data', []):
        cost = row.get('cost', {}).get('text', {})
        if (row.get('type') == 'chat' and cost.get('input', {}).get('price') == 0
                and cost.get('output', {}).get('price') == 0):
            models.append({'id': row['id'], 'name': row.get('name') or row['id']})
    return models


def configure(config, body, provider='opencode'):
    from . import ai_settings
    with ai_settings.LOCK:
        settings = ai_settings.load(config)
        previous = settings.get('llm') or {}
        key = body.get('api_key') or (previous.get('api_key', '') if previous.get('provider') == provider else '')
        label = 'Groq' if provider == 'groq' else 'OpenCode'
        if not isinstance(key, str) or not key.strip() or len(key) > 2048 or any(c in key for c in '\r\n'):
            raise ValueError(f'Nhập API key {label} hợp lệ')
        key = key.strip()
        models = GROQ_MODELS if provider == 'groq' else free_models(key)
        model = body.get('model')
        if model not in {row['id'] for row in models}:
            raise ValueError(f'Chọn model trong danh sách {label}')
        settings['llm'] = {'provider': provider, 'model': model, 'api_key': key, 'url': GROQ_BASE if provider == 'groq' else BASE,
                           'label': label, 'free_models': models}
        destination = Path(config['AI_SETTINGS_FILE'])
        destination.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary = tempfile.mkstemp(dir=destination.parent, prefix='.llm-')
        try:
            with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
                json.dump(settings, stream, ensure_ascii=False)
            os.replace(temporary, destination)
            if os.name != 'nt':
                destination.chmod(0o600)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        return ai_settings.public(settings)
