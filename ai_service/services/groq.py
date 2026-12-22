"""Groq model profiles and the latest observed quota per credential and model."""
import hashlib
import re
from threading import Lock
import time

BASE = 'https://api.groq.com/openai/v1'
MODELS = [
    {'id': 'openai/gpt-oss-20b', 'name': 'GPT-OSS 20B'},
    {'id': 'openai/gpt-oss-120b', 'name': 'GPT-OSS 120B'},
    {'id': 'qwen/qwen3.8-27b', 'name': 'Qwen 3.8 27B'},
]
_LOCK = Lock()
_OBSERVATIONS = {}


def _identity(model, api_key):
    return model, hashlib.sha256(api_key.encode()).digest()


def _count(value):
    return int(value) if isinstance(value, str) and re.fullmatch(r'[0-9]{1,12}', value) else None


def _reset_at(value, observed_at):
    if not value or len(value) > 32 or not re.fullmatch(r'(?:[0-9]+(?:\.[0-9]+)?(?:ms|h|m|s))+', value):
        return None
    scale = {'h': 3600, 'm': 60, 's': 1, 'ms': .001}
    return observed_at + sum(float(number) * scale[unit]
                             for number, unit in re.findall(r'([0-9]+(?:\.[0-9]+)?)(ms|h|m|s)', value))


def observe(config, headers, status, usage=None):
    model = config['ASSISTANT_MODEL']
    now = time.time()
    observation = {'model': model, 'observed_at': now, 'status': status}
    for name in ('requests', 'tokens'):
        observation[name] = {
            'limit': _count(headers.get('x-ratelimit-limit-' + name)),
            'remaining': _count(headers.get('x-ratelimit-remaining-' + name)),
            'reset_at': _reset_at(headers.get('x-ratelimit-reset-' + name), now),
        }
    retry = _count(headers.get('retry-after'))
    observation['retry_at'] = now + retry if retry is not None else None
    if isinstance(usage, dict):
        observation['usage'] = {name: usage[name] for name in ('prompt_tokens', 'completion_tokens')
                                if type(usage.get(name)) is int and usage[name] >= 0}
    identity = _identity(model, config.get('ASSISTANT_API_KEY', ''))
    with _LOCK:
        _OBSERVATIONS.pop(identity, None)
        _OBSERVATIONS[identity] = observation
        if len(_OBSERVATIONS) > 16:
            _OBSERVATIONS.pop(next(iter(_OBSERVATIONS)))
    return retry


def latest(llm):
    if llm.get('provider') != 'groq':
        return None
    with _LOCK:
        return _OBSERVATIONS.get(_identity(llm['model'], llm.get('api_key', '')))
