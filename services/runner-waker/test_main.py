"""Isolated core runner reconciliation tests; no network or secret access."""
import importlib.util
import sys
import types
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

def stub(name):
    value = types.ModuleType(name)
    sys.modules[name] = value
    return value

def import_waker():
    # Production SDKs are irrelevant to the exact decision logic. All
    # interfaces are fake; fail if a test ever attempts a credential call.
    def deny(*args, **kwargs):
        raise AssertionError("unmocked external operation")
    framework=stub("functions_framework"); framework.http=lambda fn: fn
    google=stub("google"); google.auth=stub("google.auth"); google.auth.default=deny
    cloud=stub("google.cloud"); cloud.secretmanager=stub("google.cloud.secretmanager")
    cloud.secretmanager.SecretManagerServiceClient=lambda: types.SimpleNamespace(access_secret_version=deny)
    req=stub("requests");req.get=req.post=req.delete=deny
    crypto=stub("cryptography"); hazmat=stub("cryptography.hazmat")
    primes=stub("cryptography.hazmat.primitives");primes.hashes=stub("cryptography.hazmat.primitives.hashes")
    primes.serialization=stub("cryptography.hazmat.primitives.serialization")
    asym=stub("cryptography.hazmat.primitives.asymmetric");asym.padding=stub("cryptography.hazmat.primitives.asymmetric.padding")
    spec=importlib.util.spec_from_file_location("runner_waker_fixture",Path(__file__).with_name("main.py"))
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    return mod

m=import_waker()
LABELS=["self-hosted","elevate-critical"]
JOB=42
NAME="jit-critical-42"
def vm(age=90):
    return {"name":NAME,"id":"12345","zone":f"https://www.googleapis.com/compute/v1/projects/{m.PROJECT}/zones/{m.ZONE}","labels":{"lane":"elevate-critical","job-id":"42"},
            "creationTimestamp":(datetime.now(timezone.utc)-timedelta(minutes=age)).isoformat()}
def job(status="queued",runner=NAME):
    return {"id":JOB,"status":status,"labels":LABELS,"runner_name":runner}
def response(body=None,status=200):
    r=Mock();r.status_code=status;r.json.return_value=body if body is not None else {};return r

class RunnerRecovery(unittest.TestCase):
    def setUp(self):
        self.read=patch.object(m,"_read_instance").start()
        self.read.return_value=vm()
        self.job=patch.object(m,"_read_job").start();self.job.return_value=job()
        self.token=patch.object(m,"_gh_token",return_value="test-token").start()
        self.headers=patch.object(m,"_gce_headers",return_value={}).start()
        self.find_patcher=patch.object(m,"_find_runner_registration",return_value=None);self.find=self.find_patcher.start()
        self.get=patch.object(m.requests,"get",return_value=response({"contents":"Job monitor completed with result: Failed"})).start()
        self.delete=patch.object(m.requests,"delete",return_value=response({"name":"op"})).start()
        self.await_op=patch.object(m,"_await_insert_operation").start()
        self.remove_patcher=patch.object(m,"_delete_runner_registration",return_value=True);self.remove=self.remove_patcher.start()
        self.pool=patch.object(m,"_read_owned_pool",return_value=[]).start()
        self.capacity=patch.object(m,"_address_capacity",return_value=True).start()
        self.mint=patch.object(m,"_mint_jitconfig",return_value="synthetic").start()
        self.post=patch.object(m.requests,"post",return_value=response({"name":"insert-op"})).start()
        self.addCleanup(patch.stopall)
    def test_reclaims_queued_exited_exact_vm_and_reads_back_before_registration_delete(self):
        self.read.side_effect=[vm(),vm(),None]
        self.assertTrue(m.reclaim_zombie_vm(JOB,LABELS))
        self.delete.assert_called_once()
        self.assertTrue(self.delete.call_args.kwargs["params"]["requestId"])
        self.await_op.assert_called_once_with("op",NAME)
        self.remove.assert_called_once_with(NAME,"test-token")
    def test_keeps_in_progress_job(self):
        self.job.return_value=job("in_progress")
        self.assertFalse(m.reclaim_zombie_vm(JOB,LABELS));self.delete.assert_not_called()
    def test_keeps_online_or_busy_runner(self):
        for runner in [{"status":"online","busy":False},{"status":"offline","busy":True},{"status":"offline"}]:
            self.find.return_value=runner
            self.assertFalse(m.reclaim_zombie_vm(JOB,LABELS))
        self.delete.assert_not_called()
    def test_requires_exact_owner_and_45min_window(self):
        self.read.return_value=vm(10)
        self.assertFalse(m.reclaim_zombie_vm(JOB,LABELS))
        self.read.return_value={**vm(),"labels":{"lane":"unrelated","job-id":"42"}}
        self.assertFalse(m.reclaim_zombie_vm(JOB,LABELS))
        self.delete.assert_not_called()
    def test_queued_job_requires_terminal_service_evidence(self):
        self.get.return_value=response({"contents":"Listening for Jobs"})
        self.assertFalse(m.reclaim_zombie_vm(JOB,LABELS));self.delete.assert_not_called()
    def test_does_not_delete_changed_vm_or_job(self):
        self.read.side_effect=[vm(),{**vm(),"id":"54321"}]
        self.assertFalse(m.reclaim_zombie_vm(JOB,LABELS));self.delete.assert_not_called()
        self.read.side_effect=[vm(),vm()]
        self.job.side_effect=[job(),job("in_progress")]
        self.assertFalse(m.reclaim_zombie_vm(JOB,LABELS));self.delete.assert_not_called()
    def test_pending_delete_does_not_remint_registration(self):
        self.read.side_effect=[vm(),vm(),vm()]
        self.assertFalse(m.reclaim_zombie_vm(JOB,LABELS));self.remove.assert_not_called()
    def test_pool_reconciliation_is_bounded(self):
        self.pool.return_value=[(vm(),"elevate-critical",str(i)) for i in range(5)]
        with patch.object(m,"reclaim_zombie_vm",return_value=True) as reaper:
            self.assertEqual(m.reclaim_stale_pool(),2)
            self.assertEqual(reaper.call_count,2)
    def test_create_defers_if_job_not_queued_or_instance_already_exists(self):
        self.job.return_value=job("in_progress")
        self.assertEqual(m.create_runner_for_job(JOB,LABELS)["reason"],"job-not-authoritatively-queued")
        self.job.return_value=job()
        self.assertEqual(m.create_runner_for_job(JOB,LABELS)["reason"],"already-exists")
        self.mint.assert_not_called();self.post.assert_not_called()
    def test_quota_blocks_mint_and_insert(self):
        self.read.return_value=None;self.capacity.return_value=False
        self.assertEqual(m.create_runner_for_job(JOB,LABELS)["reason"],"runner-address-capacity")
        self.mint.assert_not_called();self.post.assert_not_called()
    def test_existing_quota_allows_one_exact_queued_job(self):
        self.read.return_value=None
        self.assertTrue(m.create_runner_for_job(JOB,LABELS)["created"])
        self.mint.assert_called_once_with(NAME,LABELS,"test-token")
        self.post.assert_called_once()
    def completed_job(self, runner=NAME):
        now=datetime.now(timezone.utc)
        return {**job("completed",runner),"runner_id":123,
                "started_at":(now-timedelta(minutes=30)).isoformat(),
                "completed_at":(now-timedelta(minutes=20)).isoformat()}

    def test_completed_event_reclaims_actual_owned_same_lane_runner(self):
        self.job.return_value=self.completed_job("jit-critical-99")
        self.read.return_value={**vm(),"name":"jit-critical-99","labels":{"lane":"elevate-critical","job-id":"99"}}
        self.assertTrue(m.delete_runner_for_job(JOB,LABELS)["deleted"])
        self.assertIn("/instances/jit-critical-99",self.delete.call_args.args[0])
        self.assertTrue(self.delete.call_args.kwargs["params"]["requestId"])

    def test_completed_event_refuses_unowned_different_lane_or_unverified_vm(self):
        for runner in ["jit-critical-99","jit-ci-42","unrelated"]:
            self.job.return_value=self.completed_job(runner)
            if runner=="jit-critical-99":
                with self.assertRaises(RuntimeError):
                    m.delete_runner_for_job(JOB,LABELS)
            else:
                self.assertFalse(m.delete_runner_for_job(JOB,LABELS)["deleted"])
        self.delete.assert_not_called()

    def test_completion_never_deletes_newer_incarnation_or_busy_registration(self):
        self.job.return_value=self.completed_job()
        self.read.return_value=vm(10)
        self.assertFalse(m.delete_runner_for_job(JOB,LABELS)["deleted"])
        self.read.return_value=vm()
        self.find.return_value={"id":123,"status":"online","busy":True}
        self.assertFalse(m.delete_runner_for_job(JOB,LABELS)["deleted"])
        self.find.return_value={"id":456,"status":"offline","busy":False}
        self.assertFalse(m.delete_runner_for_job(JOB,LABELS)["deleted"])
        self.delete.assert_not_called()

    def test_completion_requires_current_timestamp_receipt_and_fresh_vm_identity(self):
        self.job.return_value=job("completed")
        self.assertFalse(m.delete_runner_for_job(JOB,LABELS)["deleted"])
        self.job.return_value=self.completed_job()
        self.read.side_effect=[vm(),{**vm(),"id":"54321"}]
        self.assertFalse(m.delete_runner_for_job(JOB,LABELS)["deleted"])
        self.read.side_effect=[vm(),vm()]
        self.job.side_effect=[self.completed_job(),job("in_progress")]
        self.assertFalse(m.delete_runner_for_job(JOB,LABELS)["deleted"])
        self.delete.assert_not_called()
    def test_registration_delete_requires_offline_not_busy(self):
        self.remove_patcher.stop()
        for value in ({"id":1,"status":"online","busy":False},{"id":1,"status":"offline","busy":True}):
            self.find.return_value=value
            self.assertFalse(m._delete_runner_registration(NAME,"test-token"))
        self.delete.assert_not_called()
        self.find.return_value={"id":1,"status":"offline","busy":False}
        self.delete.return_value=response(status=204)
        self.assertTrue(m._delete_runner_registration(NAME,"test-token"))
        self.delete.assert_called_once()
    def test_does_not_mint_for_unverified_id_or_label(self):
        self.assertFalse(m.create_runner_for_job("../unexpected",LABELS)["created"])
        self.assertFalse(m.create_runner_for_job(JOB,["ubuntu-latest"])["created"])
        self.job.assert_not_called()
        self.mint.assert_not_called()
    def test_exact_lookup_rejects_partial_or_unexpected_name(self):
        self.find_patcher.stop()
        for body in ({"total_count":2,"runners":[]},{"total_count":1,"runners":[{"id":1,"name":"other"}]}):
            self.get.return_value=response(body)
            with self.assertRaises(RuntimeError):
                m._find_runner_registration(NAME,"test-token")
        self.get.return_value=response({"total_count":0,"runners":[]})
        self.assertIsNone(m._find_runner_registration(NAME,"test-token"))
        self.assertEqual(self.get.call_args.kwargs["params"]["name"],NAME)

class FakeTime:
    def __init__(self): self.now=1000.0
    def time(self): return self.now
    def sleep(self, seconds): self.now+=seconds

class MintRace(unittest.TestCase):
    """The Dec 26 duplicate-create race: a 409 from generate-jitconfig
    must never delete a registration whose sibling create is mid-insert."""
    def setUp(self):
        self.w=import_waker()
        w=self.w
        self.read=patch.object(w,"_read_instance",return_value=None).start()
        self.find=patch.object(w,"_find_runner_registration",
            return_value={"id":1,"status":"offline","busy":False}).start()
        self.remove=patch.object(w,"_delete_runner_registration",return_value=True).start()
        self.clock=patch.object(w,"time",FakeTime()).start()
        self.post=patch.object(w.requests,"post").start()
        self.addCleanup(patch.stopall)
    def mint(self):
        return self.w._mint_jitconfig(NAME,LABELS,"test-token")
    def test_409_refuses_when_sibling_instance_appears_in_window(self):
        self.post.side_effect=[response(status=409),response({"encoded_jit_config":"cfg"})]
        self.read.side_effect=[None,vm()]
        with self.assertRaises(RuntimeError):
            self.mint()
        self.remove.assert_not_called()
        self.assertEqual(self.post.call_count,1)
    def test_409_refuses_when_registration_connects_in_window(self):
        self.post.side_effect=[response(status=409),response({"encoded_jit_config":"cfg"})]
        self.find.side_effect=[{"id":1,"status":"offline","busy":False},
                               {"id":1,"status":"online","busy":False}]
        with self.assertRaises(RuntimeError):
            self.mint()
        self.remove.assert_not_called()
        self.assertEqual(self.post.call_count,1)
    def test_409_deletes_only_after_window_proves_orphan(self):
        self.post.side_effect=[response(status=409),response({"encoded_jit_config":"cfg"})]
        self.assertEqual(self.mint(),"cfg")
        self.remove.assert_called_once_with(NAME,"test-token")
        self.assertEqual(self.post.call_count,2)
    def test_create_defers_to_live_registration_without_minting(self):
        w=self.w
        jobmock=patch.object(w,"_read_job",return_value=job()).start()
        patch.object(w,"_gh_token",return_value="test-token").start()
        patch.object(w,"_read_owned_pool",return_value=[]).start()
        patch.object(w,"_address_capacity",return_value=True).start()
        mint=patch.object(w,"_mint_jitconfig",return_value="synthetic").start()
        self.find.return_value={"id":1,"status":"online","busy":False}
        result=w.create_runner_for_job(JOB,LABELS)
        self.assertEqual(result["reason"],"already-exists")
        mint.assert_not_called()

if __name__=="__main__": unittest.main()
