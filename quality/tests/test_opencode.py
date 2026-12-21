import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from ai_service.services import ai_settings, opencode, assistant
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
