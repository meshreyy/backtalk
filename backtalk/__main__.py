"""Run with python3 -m backtalk."""

import argparse
import json
import os
from pathlib import Path

from .core import Interview
from .providers import DemoModel, GroqModel, OpenAIModel
from .config import load_local_env


def main():
    load_local_env()
    parser = argparse.ArgumentParser(description="Practice explaining a project, one question at a time.")
    parser.add_argument("--profile", type=Path, default=Path("examples/project.json"))
    parser.add_argument("--focus", default="technical deep dive")
    parser.add_argument("--questions", type=int, default=5)
    parser.add_argument("--provider", choices=("openai", "groq"), default="openai")
    parser.add_argument("--model", help="Override the selected provider's model")
    parser.add_argument("--demo", action="store_true", help="Use scripted offline responses, not an LLM")
    args = parser.parse_args()
    try:
        profile = json.loads(args.profile.read_text())
        key_variable = "GROQ_API_KEY" if args.provider == "groq" else "OPENAI_API_KEY"
        key = os.environ.get(key_variable, "").strip()
        if not args.demo and not key:
            parser.error("Set {} or use --demo for the offline flow.".format(key_variable))
        if args.provider == "groq":
            model_name = args.model or os.environ.get("GROQ_MODEL", "openai/gpt-oss-20b")
            model = GroqModel(key, model_name)
        else:
            model_name = args.model or os.environ.get("OPENAI_MODEL", "gpt-4.1-mini")
            model = OpenAIModel(key, model_name)
        if args.demo:
            model = DemoModel()
        interview = Interview(profile, model, args.focus, args.questions)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print("\nBacktalk — {}".format(profile["name"]))
    if args.demo:
        print("DEMO: scripted follow-ups; no AI calls.")
    elif args.provider == "groq":
        print("Project and answers are sent to Groq. Provider data policies apply.")
    else:
        print("Project and answers are sent to OpenAI; API response storage is disabled.")
    if not args.demo:
        print("Model: {}".format(model_name))
    print("Nothing is saved locally. Type /quit to end.\n")
    try:
        while not interview.complete:
            try:
                question = interview.question()
            except RuntimeError as exc:
                print("\n{}".format(exc))
                if input("Press Enter to retry, or type /quit: ").strip() == "/quit":
                    return
                continue
            print("Interviewer [{}/{}]: {}".format(interview.answered + 1, interview.limit, question))
            while True:
                answer = input("\nYou: ").strip()
                if answer == "/quit":
                    return
                try:
                    interview.answer(answer)
                    break
                except ValueError as exc:
                    print(exc)
            print()
        print("Interview complete. You answered {} questions.".format(interview.answered))
    except (EOFError, KeyboardInterrupt):
        print("\nInterview ended.")


if __name__ == "__main__":
    main()
