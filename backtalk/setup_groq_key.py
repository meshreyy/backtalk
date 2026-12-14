"""Save a Groq API key to the ignored local .env file."""

from getpass import getpass
import os
import re
import tempfile

from .config import LOCAL_ENV_FILE


def main():
    key = getpass("Enter a new Groq API key (input hidden): ").strip()
    if not key:
        raise SystemExit("No key entered. Nothing was changed.")

    existing = LOCAL_ENV_FILE.read_text(encoding="utf-8").splitlines() if LOCAL_ENV_FILE.exists() else []
    key_line = re.compile(r"^\s*(?:export\s+)?GROQ_API_KEY\s*=")
    if any(key_line.match(line) for line in existing):
        if input("A Groq key is already in .env. Replace it? [y/N] ").strip().lower() != "y":
            raise SystemExit("Kept the existing local key.")

    preserved = [line for line in existing if not key_line.match(line)]
    preserved.append("GROQ_API_KEY=" + key)
    contents = "\n".join(preserved).rstrip() + "\n"

    LOCAL_ENV_FILE.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_path = tempfile.mkstemp(prefix=".env.", dir=LOCAL_ENV_FILE.parent)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as env_file:
            env_file.write(contents)
        os.replace(temp_path, LOCAL_ENV_FILE)
        os.chmod(LOCAL_ENV_FILE, 0o600)
    except Exception:
        try:
            os.unlink(temp_path)
        except FileNotFoundError:
            pass
        raise

    print("Saved the key to the ignored .env file. Restart Backtalk to use it.")


if __name__ == "__main__":
    main()
