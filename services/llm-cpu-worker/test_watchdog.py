import os
import signal
import unittest
from unittest import mock

from watchdog import (
    DEFAULT_MAX_TASK_SECONDS,
    _seconds,
    overdue_tasks,
    slot_tasks,
    supervise,
)


def processing(slot_id=0, task_id=7):
    return [{'id': slot_id, 'is_processing': True, 'id_task': task_id}]


class SlotTasksTest(unittest.TestCase):
    def test_extracts_only_processing_tasks_with_ids(self):
        slots = [
            {'id': 0, 'is_processing': True, 'id_task': 7},
            {'id': 1, 'is_processing': False},
            {'id': 2, 'is_processing': True},
            'not-a-slot',
        ]
        self.assertEqual(slot_tasks(slots), [(0, 7)])
        self.assertEqual(slot_tasks(None), [])
        self.assertEqual(slot_tasks({'id': 0}), [])


class OverdueTasksTest(unittest.TestCase):
    def test_task_is_overdue_only_past_the_bound(self):
        first_seen = {}
        self.assertEqual(overdue_tasks(processing(), first_seen, 100, 60), [])
        self.assertEqual(overdue_tasks(processing(), first_seen, 160, 60), [])
        self.assertEqual(overdue_tasks(processing(), first_seen, 161, 60), [(0, 7)])

    def test_new_task_and_idle_slot_reset_the_clock(self):
        first_seen = {}
        overdue_tasks(processing(task_id=7), first_seen, 100, 60)
        overdue_tasks(processing(task_id=8), first_seen, 150, 60)
        self.assertEqual(first_seen, {(0, 8): 150})
        overdue_tasks([], first_seen, 200, 60)
        self.assertEqual(first_seen, {})


class FakeClock:
    def __init__(self):
        self.t = 0

    def now(self):
        return self.t

    def sleep(self, seconds):
        self.t += seconds


class SuperviseTest(unittest.TestCase):
    def run_supervise(self, make_fetch, **overrides):
        """make_fetch(state) -> (fetch_json, fetch_status or None)."""
        clock = FakeClock()
        state = {'alive': True}
        signals = []
        messages = []
        fetch_json, fetch_status = make_fetch(state)

        def kill(pid, sig):
            signals.append(sig)
            if sig in (signal.SIGTERM, signal.SIGKILL):
                state['alive'] = False

        options = {
            'port': 8080,
            'api_key': 'test-key',
            'server_pid': 4242,
            'max_task_seconds': 60,
            'unreachable_seconds': 30,
            'startup_seconds': 30,
            'poll_seconds': 15,
            'fetch_json': fetch_json,
            'fetch_status': fetch_status or (lambda port, path, timeout: 200),
            'alive': lambda pid: state['alive'],
            'kill': kill,
            'now': clock.now,
            'sleep': clock.sleep,
            'log': lambda message, **kwargs: messages.append(message),
        }
        options.update(overrides)
        result = supervise(**options)
        return result, signals, messages

    def test_returns_zero_when_server_exits_on_its_own(self):
        def make_fetch(state):
            calls = {'count': 0}

            def fetch_json(port, path, api_key, timeout):
                calls['count'] += 1
                if calls['count'] == 3:
                    state['alive'] = False
                return []

            return fetch_json, None

        result, signals, messages = self.run_supervise(make_fetch)
        self.assertEqual(result, 0)
        self.assertEqual(signals, [])
        self.assertEqual(messages, [])

    def test_task_within_bound_then_completion_is_not_a_wedge(self):
        def make_fetch(state):
            calls = {'count': 0}

            def fetch_json(port, path, api_key, timeout):
                calls['count'] += 1
                if calls['count'] <= 3:
                    return processing()
                if calls['count'] == 6:
                    state['alive'] = False
                return []

            return fetch_json, None

        result, signals, messages = self.run_supervise(make_fetch)
        self.assertEqual(result, 0)
        self.assertEqual(signals, [])
        self.assertEqual(messages, [])

    def test_overrunning_task_terminates_the_server(self):
        def make_fetch(state):
            return (lambda port, path, api_key, timeout: processing()), None

        result, signals, messages = self.run_supervise(make_fetch)
        self.assertEqual(result, 1)
        self.assertEqual(signals, [signal.SIGTERM])
        self.assertTrue(any('MODEL_WATCHDOG_TASK_OVERRUN' in m for m in messages))

    def test_unreachable_http_layer_terminates_the_server(self):
        def make_fetch(state):
            def fetch_json(port, path, api_key, timeout):
                raise ConnectionError('refused')

            return fetch_json, None

        result, signals, messages = self.run_supervise(make_fetch)
        self.assertEqual(result, 1)
        self.assertEqual(signals, [signal.SIGTERM])
        self.assertTrue(any('MODEL_WATCHDOG_SERVER_UNREACHABLE' in m for m in messages))

    def test_server_that_never_becomes_ready_terminates(self):
        def make_fetch(state):
            return (lambda port, path, api_key, timeout: []), \
                (lambda port, path, timeout: 503)

        result, signals, messages = self.run_supervise(make_fetch)
        self.assertEqual(result, 1)
        self.assertEqual(signals, [signal.SIGTERM])
        self.assertTrue(any('MODEL_WATCHDOG_STARTUP_TIMEOUT' in m for m in messages))


class SecondsConfigTest(unittest.TestCase):
    def test_defaults_and_overrides(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(_seconds('MODEL_WATCHDOG_MAX_TASK_SECONDS',
                                      DEFAULT_MAX_TASK_SECONDS),
                             DEFAULT_MAX_TASK_SECONDS)
        with mock.patch.dict(os.environ,
                             {'MODEL_WATCHDOG_MAX_TASK_SECONDS': '120'},
                             clear=True):
            self.assertEqual(_seconds('MODEL_WATCHDOG_MAX_TASK_SECONDS', 360), 120)
        with mock.patch.dict(os.environ,
                             {'MODEL_WATCHDOG_MAX_TASK_SECONDS': '0'},
                             clear=True):
            with self.assertRaisesRegex(ValueError, 'MODEL_WATCHDOG_CONFIGURATION'):
                _seconds('MODEL_WATCHDOG_MAX_TASK_SECONDS', 360)


if __name__ == '__main__':
    unittest.main()
