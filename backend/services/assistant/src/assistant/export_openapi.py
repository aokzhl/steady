import argparse
import json
from pathlib import Path

from assistant.app import create_app


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Export the Assistant OpenAPI contract."
    )
    parser.add_argument("output", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    document = json.dumps(create_app().openapi(), indent=2, sort_keys=True) + "\n"
    if args.check:
        if (
            not args.output.is_file()
            or args.output.read_text(encoding="utf-8") != document
        ):
            parser.exit(1, f"{args.output} is stale. Run mise run contracts:export.\n")
    else:
        args.output.write_text(document, encoding="utf-8")


if __name__ == "__main__":
    main()
