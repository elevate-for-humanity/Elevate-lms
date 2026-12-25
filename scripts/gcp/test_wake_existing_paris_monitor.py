import unittest
from unittest.mock import Mock
from wake_existing_paris_monitor import wake, API, WAKER, REPO

def job(**changes): return {"id":42,"name":"monitor","status":"queued","labels":["self-hosted","elevate-critical"],"run_id":99,**changes}
def run(**changes): return {"id":99,"head_branch":"main","repository":{"full_name":REPO},"path":".github/workflows/paris-code-repair.yml",**changes}
class SafeWake(unittest.TestCase):
    def test_exact_original_job_only(self):
        call=Mock(side_effect=[job(),run(),job(),{"ok":True,"created":True,"secret":"never log"}])
        secret=Mock(return_value="fixture-only-secret")
        result=wake("42","fixture-token",call,secret)
        self.assertEqual(result,{"result":"WAKE_REQUEST_RETURNED","runId":99,"jobId":42,"accepted":True,"created":True,"reason":"none_or_unverified"})
        self.assertEqual(call.call_args_list[-1].args[0],WAKER)
        self.assertEqual(call.call_args_list[-1].args[2],{"job_id":42})
        secret.assert_called_once()
    def test_other_job_or_lane_rejected(self):
        for item in [job(name="prepare"),job(labels=["ubuntu-latest"]),job(id=43)]:
            call=Mock(return_value=item);secret=Mock()
            with self.assertRaises(RuntimeError):wake("42","fixture-token",call,secret)
            secret.assert_not_called()
    def test_other_repo_branch_or_workflow_rejected(self):
        for item in [run(head_branch="feature"),run(path=".github/workflows/other.yml"),run(repository={"full_name":"other/repo"})]:
            call=Mock(side_effect=[job(),item]);secret=Mock()
            with self.assertRaises(RuntimeError):wake("42","fixture-token",call,secret)
            secret.assert_not_called()
    def test_no_longer_queued_or_changed_never_wakes(self):
        for replies in [[job(status="in_progress")],[job(),run(),job(status="completed")]]:
            call=Mock(side_effect=replies);secret=Mock()
            self.assertNotEqual(wake("42","fixture-token",call,secret)["result"],"WAKE_REQUEST_RETURNED")
            secret.assert_not_called()
    def test_capacity_deferral_is_not_creation(self):
        call=Mock(side_effect=[job(),run(),job(),{"ok":True,"created":False,"reason":"runner-address-capacity"}])
        self.assertFalse(wake("42","fixture-token",call,lambda:"fixture-only-secret")["created"])
if __name__=="__main__":unittest.main()
