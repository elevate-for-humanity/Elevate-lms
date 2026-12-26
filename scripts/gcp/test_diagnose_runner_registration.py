import unittest
from diagnose_runner_registration import owned_instances, classify_serial, extract_evidence

class DiagnosticTest(unittest.TestCase):
    def test_exact_owned_lanes_only(self):
        base = {'name':'jit-critical-12','id':'345','zone':'us-central1-a','labels':{'lane':'elevate-critical','job-id':'12'},'creationTimestamp':'2026-12-25'}
        self.assertEqual([job for _,job in owned_instances([base,{**base,'name':'other'}, {**base,'zone':'us-central1-b'}, {**base,'labels':{'lane':'elevate-critical','job-id':'13'}},{**base,'id':'x'}])],['12'])
    def test_typed_output_not_raw_text(self):
        data=classify_serial('Connected to GitHub\nListening for Jobs\nRunning job: monitor\nJob monitor completed with result: Failed\nsecret=<redacted>')
        self.assertEqual(set(data),{'connected','listening','job_started','job_terminal','agent_exited','registration_rejected'})
        self.assertTrue(all(data[k] for k in ('connected','listening','job_started','job_terminal')))
        self.assertNotIn('UNSAFE',str(data))
    def test_idle_and_rejected_distinguished(self):
        self.assertFalse(classify_serial('no runner status')['job_started'])
        self.assertTrue(classify_serial('Runner registration failed: Unauthorized')['registration_rejected'])
    def test_invalid_inventory(self):
        with self.assertRaises(ValueError): owned_instances({'items': []})
    def test_extract_names_started_jobs(self):
        ev=extract_evidence('Connected to GitHub\nListening for Jobs\nRunning job: monitor\nJob monitor completed with result: Succeeded\nRunning job: monitor\n')
        self.assertEqual(ev['jobs_started'],['monitor'])
        self.assertEqual(ev['job_results'],['Succeeded'])
        self.assertEqual(ev['rejection_lines'],[])
    def test_extract_rejection_lines_are_redacted(self):
        ev=extract_evidence('jit registration ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 expired while registering\n')
        self.assertEqual(len(ev['rejection_lines']),1)
        self.assertNotIn('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',ev['rejection_lines'][0])
        self.assertIn('[redacted]',ev['rejection_lines'][0])

if __name__ == '__main__': unittest.main()
