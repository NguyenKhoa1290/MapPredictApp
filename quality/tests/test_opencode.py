import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from ai_service.services import ai_settings, groq, opencode, assistant
from ai_service.services.assistant_context import bound, GROQ_OUTPUT_LIMIT
from shared.tabular import PredictionError


class OpenCodeTests(unittest.TestCase):
    def test_free_catalog_requires_explicit_zero_prices(self):
        data = {'data': [
            {'id': 'free', 'type': 'chat', 'cost': {'text': {'input': {'price': 0}, 'output': {'price': 0}}}},
            {'id': 'paid-free-name', 'type': 'chat', 'cost': {'text': {'input': {'price': 1}, 'output': {'price': 0}}}},
            {'id': 'unknown', 'type': 'chat'},
        ]}
        response = Mock()
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        response.read.return_value = json.dumps(data).encode()
        with patch.object(opencode, 'build_opener') as opener:
            opener.return_value.open.return_value = response
            self.assertEqual(opencode.free_models('test-key'), [{'id': 'free', 'name': 'free'}])

    def test_single_model_is_used_for_old_modes_and_key_is_private(self):
        with tempfile.TemporaryDirectory() as folder:
            config = {'AI_SETTINGS_FILE': str(Path(folder) / 'settings.json'), 'ASSISTANT_EMBEDDING_MODEL': 'test'}
            with patch.object(opencode, 'free_models', return_value=[{'id': 'free', 'name': 'Free'}]):
                public = opencode.configure(config, {'api_key': 'private-test-key', 'model': 'free'})
                self.assertNotIn('private-test-key', json.dumps(public))
                self.assertTrue(public['llm']['has_api_key'])
                for mode in ('fast', 'smart'):
                    loaded = ai_settings.model_config(config, mode)
                    self.assertEqual(loaded['ASSISTANT_MODEL'], 'free')
                    self.assertFalse(loaded['ASSISTANT_REQUIRE_PASSCODE'])
                    self.assertEqual(loaded['ASSISTANT_SUPPORTED_EFFORTS'], ['auto'])
                with self.assertRaises(ValueError):
                    opencode.configure(config, {'model': 'paid'})
                self.assertEqual(ai_settings.load(config)['llm']['model'], 'free')

    def test_opencode_does_not_send_effort_or_internal_key_and_reports_limit(self):
        config = {'ASSISTANT_URL': opencode.BASE, 'ASSISTANT_MODEL': 'free', 'ASSISTANT_PROVIDER': 'opencode',
                  'ASSISTANT_API_KEY': 'private-test-key', 'ASSISTANT_EFFORT': 'high'}
        error = HTTPError(opencode.BASE, 429, 'limit', {}, None)
        with patch.object(assistant, 'build_opener') as opener:
            opener.return_value.open.side_effect = error
            with self.assertRaises(PredictionError) as caught:
                assistant.call_model([{'role': 'user', 'content': 'hello'}], config)
            self.assertEqual(caught.exception.code, 'OPENCODE_UNAVAILABLE')
            request = opener.return_value.open.call_args.args[0]
            self.assertNotIn('reasoning_effort', json.loads(request.data))
            self.assertEqual(request.get_header('Authorization'), 'Bearer private-test-key')

    def test_groq_switch_uses_private_key_and_json_mode(self):
        with tempfile.TemporaryDirectory() as folder:
            config = {'AI_SETTINGS_FILE': str(Path(folder) / 'settings.json'), 'ASSISTANT_EMBEDDING_MODEL': 'test'}
            with patch.object(opencode, 'free_models', return_value=[{'id': 'free', 'name': 'Free'}]):
                opencode.configure(config, {'api_key': 'old-key', 'model': 'free'})
            model = opencode.GROQ_MODELS[0]['id']
            with self.assertRaises(ValueError):
                opencode.configure(config, {'model': model}, 'groq')
            settings = opencode.configure(config, {'api_key': 'groq-test-key', 'model': model}, 'groq')
            self.assertNotIn('groq-test-key', json.dumps(settings))
            loaded = ai_settings.model_config(config, 'smart')
            self.assertFalse(loaded['ASSISTANT_REQUIRE_PASSCODE'])
            self.assertEqual(loaded['ASSISTANT_SUPPORTED_EFFORTS'], ['auto'])
            with patch.object(assistant, 'build_opener') as opener:
                opener.return_value.open.side_effect = HTTPError(opencode.GROQ_BASE, 429, 'limit', {}, None)
                with self.assertRaises(PredictionError) as caught:
                    assistant.call_model([{'role': 'user', 'content': 'hello'}], loaded)
                self.assertEqual(caught.exception.code, 'GROQ_UNAVAILABLE')
                request = opener.return_value.open.call_args.args[0]
                payload = json.loads(request.data)
                self.assertEqual(payload['response_format'], {'type': 'json_object'})
                self.assertEqual(payload['max_completion_tokens'], GROQ_OUTPUT_LIMIT)
                self.assertEqual(request.full_url, opencode.GROQ_BASE + '/chat/completions')
                self.assertEqual(request.get_header('Authorization'), 'Bearer groq-test-key')

    def test_groq_budget_prunes_history_without_cutting_current_data(self):
        system = {'role': 'system', 'content': 'Instructions'}
        current = {'role': 'user', 'content': 'Current table and request'}
        history = [{'role': 'user', 'content': str(index) * 4000} for index in range(6)]
        messages, usage = bound([system, *history, current], groq=True)
        self.assertEqual(messages[0], system)
        self.assertEqual(messages[-1], current)
        self.assertEqual(len(messages), 6)
        self.assertEqual(len(messages[1]['content']), 600)
        self.assertLess(usage['limit'], 8000)

    def test_packed_score_columns_keep_original_names_for_edits(self):
        with tempfile.TemporaryDirectory() as folder:
            config = {'AI_SETTINGS_FILE': str(Path(folder) / 'settings.json'), 'ASSISTANT_EMBEDDING_MODEL': 'test'}
            opencode.configure(config, {'api_key': 'test', 'model': opencode.GROQ_MODELS[0]['id']}, 'groq')
            csv = b'id,x1,x2,custom\n001,2,10,12.0\n002,,3,other\n'
            proposal = {'answer': 'Remove x2', 'table_edits': [{'operation': 'delete_column', 'column': 'x2'}]}
            with patch.object(assistant, 'call_model', return_value=proposal) as call, \
                    patch.object(assistant, 'retrieve', return_value={'mode': 'keyword', 'records': []}):
                result = assistant.preview(Path(folder), b'', csv, {'scope': 'prediction', 'message': 'Delete x2'}, config)
            user_message = call.call_args.args[0][-1]['content']
            sent = json.JSONDecoder().raw_decode(user_message.split('\n', 1)[1])[0]
            self.assertEqual(sent['columns'], ['id', 'custom'])
            self.assertEqual(sent['score_columns'], ['x1', 'x2'])
            self.assertEqual(sent['rows'], [['001', '12.0', '2A'], ['002', 'other', '-3']])
            self.assertEqual(result['table_edits'][0]['column'], 'x2')
            self.assertTrue(result['token'])

    def test_groq_quota_uses_headers_for_the_selected_model_and_key(self):
        model = groq.MODELS[1]['id']
        config = {'ASSISTANT_MODEL': model, 'ASSISTANT_API_KEY': 'example-key'}
        headers = {'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-requests': '97',
                   'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '50',
                   'x-ratelimit-reset-tokens': '5.25s', 'x-ratelimit-reset-requests': '2m59.5s', 'retry-after': '6'}
        with patch.object(groq.time, 'time', return_value=100):
            self.assertEqual(groq.observe(config, headers, 429, {'prompt_tokens': 750}), 6)
        llm = {'provider': 'groq', 'model': model, 'api_key': 'example-key'}
        observed = groq.latest(llm)
        self.assertEqual(observed['requests'], {'limit': 100, 'remaining': 97, 'reset_at': 279.5})
        self.assertEqual(observed['tokens'], {'limit': 8000, 'remaining': 50, 'reset_at': 105.25})
        self.assertEqual(observed['usage'], {'prompt_tokens': 750})
        self.assertEqual(observed['retry_at'], 106)
        self.assertNotIn('example-key', json.dumps(observed))
        self.assertIsNone(groq.latest({**llm, 'api_key': 'rotated'}))
        self.assertIsNone(groq.latest({**llm, 'model': groq.MODELS[0]['id']}))

    def test_groq_reference_question_omits_csv_and_keeps_complete_sources(self):
        with tempfile.TemporaryDirectory() as folder:
            config = {'AI_SETTINGS_FILE': str(Path(folder) / 'settings.json'), 'ASSISTANT_EMBEDDING_MODEL': 'test'}
            opencode.configure(config, {'api_key': 'test', 'model': groq.MODELS[0]['id']}, 'groq')
            csv = b'id,x1\n' + b'TABLE_PRIVATE_VALUE,1\n' * 338
            records = [{'id': 'oversized', 'content': 'x' * 24000},
                       {'id': 'usable', 'content': 'Complete source D3:F3 <2m'}]
            proposal = {'answer': 'Preview', 'table_edits': [{'operation': 'delete_row', 'row_index': 0}]}
            with patch.object(assistant, 'call_model', return_value=proposal) as call, \
                    patch.object(assistant, 'retrieve', return_value={'mode': 'keyword', 'records': records}):
                result = assistant.preview(Path(folder), b'', csv,
                                           {'scope': 'prediction', 'message': 'Giải thích ngưỡng x1'}, config)
            sent = json.dumps(call.call_args.args[0])
            self.assertIn('Complete source D3:F3 <2m', sent)
            self.assertNotIn('oversized', sent)
            self.assertNotIn('TABLE_PRIVATE_VALUE', sent)
            self.assertEqual(result['row_count'], 338)
            self.assertIsNone(result['token'])
            self.assertIn('vượt ngân sách', result['answer'])
