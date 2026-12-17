"""Run the encrypted, non-interactive Socket.IO scenarios in an isolated project."""
import subprocess
from pathlib import Path


if __name__ == "__main__":
    subprocess.run(["bash", Path(__file__).parents[1] / "scripts/integration.sh", "quick"],
                   check=True)
