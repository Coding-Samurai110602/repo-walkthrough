"""python -m app [--port 8000]: the local progress app on 127.0.0.1 only."""
import argparse

from dotenv import load_dotenv


def main(argv=None):
    ap = argparse.ArgumentParser(description="Local Repo Walkthrough app: paste a public GitHub URL.")
    ap.add_argument("--port", type=int, default=None, help="port on 127.0.0.1 (default 8000)")
    args = ap.parse_args(argv)
    load_dotenv()                     # as the CLI does (walkthrough.config.get_model also calls it)

    import uvicorn

    from . import config
    from .server import create_app
    from .github import cleanup_leftovers
    port = args.port or config.DEFAULT_PORT
    for path in cleanup_leftovers():        # clones left by a server stopped mid-job
        print(f"Deleted a leftover clone: {path}", flush=True)
    print(f"Repo Walkthrough app on http://{config.HOST}:{port}/", flush=True)
    # The host is fixed: the app is local only. Access log lines carry method, path and status only.
    uvicorn.run(create_app(), host=config.HOST, port=port, log_level="info")


if __name__ == "__main__":
    main()
