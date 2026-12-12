import unittest
from unittest.mock import Mock

from backtalk.sessions import Sessions


class SessionTests(unittest.TestCase):
    def setUp(self):
        self.model = Mock()
        self.model.respond.side_effect = self.respond
        self.sessions = Sessions({"name": "Example", "goal": "Practice", "role": "Builder"}, self.model, limit=2)
        self.session = self.sessions.start()["session_id"]

    def respond(self, instructions, messages):
        if "Classify the candidate's latest utterance" in instructions:
            import json
            utterance = json.loads(messages[0]["content"])["latest_utterance"].lower()
            return '{"intent":"question"}' if any(word in utterance for word in ("what do you mean", "clarify", "what does", "why")) else '{"intent":"answer"}'
        if "candidate asked a question" in instructions:
            return "I mean your own work. Which part did you build?"
        if "practice report" in instructions:
            return 'Strengths: You explained "I built the queue worker."'
        return "Which part did you build?"

    def test_followup_has_history_and_retries_do_not_duplicate(self):
        result = self.sessions.answer(self.session, "turn1", "I built a queue.")
        self.assertEqual(result["answered"], 1)
        messages = self.model.respond.call_args[0][1]
        self.assertEqual(messages[-1]["content"], "I built a queue.")
        self.assertEqual(messages[-2]["content"], "What does your project do?")
        self.assertEqual(self.sessions.answer(self.session, "turn1", "I built a queue."), result)
        result = self.sessions.answer(self.session, "turn2", "The worker.")
        self.assertFalse(result["complete"])
        self.assertTrue(result["ready_to_finish"])
        result = self.sessions.answer(self.session, "turn3", "It handles spikes.")
        self.assertEqual(result["answered"], 3)
        self.assertFalse(result["complete"])

    def test_clarification_at_target_is_answered_without_consuming_answer(self):
        self.sessions.answer(self.session, "one", "My project")
        self.sessions.answer(self.session, "two", "My role")
        result = self.sessions.answer(self.session, "ask", "What do you mean?")
        self.assertEqual(result["answered"], 2)
        self.assertFalse(result["complete"])
        self.assertEqual(result["messages"][-2]["content"], "What do you mean?")
        self.assertEqual(result["last_intent"], "question")
        self.assertIn("candidate asked a question", self.model.respond.call_args_list[-1][0][0])
        again = self.sessions.answer(self.session, "ask", "What do you mean?")
        self.assertEqual(again, result)

    def test_feedback_is_explicit_grounded_and_cached(self):
        self.sessions.answer(self.session, "one", "I built the queue worker.")
        self.sessions.answer(self.session, "ask", "What do you mean?")
        result = self.sessions.finish(self.session)
        self.assertTrue(result["complete"])
        self.assertIn("Strengths", result["report"])
        import json
        data = json.loads(self.model.respond.call_args[0][1][0]["content"])
        self.assertEqual(data["submitted_answers"], ["I built the queue worker."])
        self.assertIn("Do not give a hiring verdict", self.model.respond.call_args[0][0])
        count = self.model.respond.call_count
        self.assertEqual(self.sessions.finish(self.session), result)
        self.assertEqual(self.model.respond.call_count, count)
        with self.assertRaises(ValueError):
            self.sessions.answer(self.session, "new", "Another answer")

    def test_feedback_failure_keeps_interview_open(self):
        with self.assertRaises(ValueError):
            self.sessions.finish(self.session)
        def fail_followup(instructions, messages):
            if "Classify the candidate's latest utterance" in instructions:
                return '{"intent":"answer"}'
            raise RuntimeError("offline")
        self.model.respond.side_effect = fail_followup
        with self.assertRaises(RuntimeError):
            self.sessions.answer(self.session, "one", "My answer")
        self.assertEqual(self.sessions.entries[self.session]["interview"].answered, 0)
        self.model.respond.side_effect = self.respond
        self.sessions.answer(self.session, "one", "My answer")
        def fail_report(instructions, messages):
            if "practice report" in instructions:
                raise RuntimeError("offline")
            return self.respond(instructions, messages)
        self.model.respond.side_effect = fail_report
        with self.assertRaises(RuntimeError):
            self.sessions.finish(self.session)
        self.assertFalse(self.sessions.entries[self.session]["finished"])
        self.model.respond.side_effect = self.respond
        self.assertFalse(self.sessions.answer(self.session, "two", "More detail")["complete"])

    def test_failure_does_not_consume_answer(self):
        original = self.model.respond
        def fail_followup(instructions, messages):
            if "Classify the candidate's latest utterance" in instructions:
                return '{"intent":"answer"}'
            raise RuntimeError("offline")
        self.model.respond.side_effect = fail_followup
        with self.assertRaises(RuntimeError):
            self.sessions.answer(self.session, "turn1", "My answer")
        self.assertEqual(self.sessions.entries[self.session]["interview"].answered, 0)
        self.model.respond.side_effect = self.respond
        result = self.sessions.answer(self.session, "turn1", "My answer")
        self.assertEqual(result["answered"], 1)

    def test_isolation_expiration_and_validation(self):
        other = self.sessions.start()["session_id"]
        self.sessions.answer(self.session, "turn1", "My answer")
        self.assertEqual(self.sessions.entries[other]["interview"].answered, 0)
        with self.assertRaises(ValueError):
            self.sessions.answer(self.session, "turn1", "Changed answer")
        with self.assertRaises(ValueError):
            self.sessions.answer(other, "turn1", " ")
        self.sessions.entries[other]["created"] -= 3601
        with self.assertRaisesRegex(ValueError, "expired"):
            self.sessions.answer(other, "turn1", "My answer")


if __name__ == "__main__":
    unittest.main()
