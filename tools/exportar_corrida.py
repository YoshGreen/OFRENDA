"""
tools/exportar_corrida.py — Empaqueta una corrida de bitácora para el dashboard externo.

Uso:
    python -m tools.exportar_corrida <run_id>
"""
from __future__ import annotations

import argparse
import sys
import zipfile
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
_RUNS_DIR = _ROOT / "bitacora" / "runs"
_EXPORT_DIR = _ROOT / "bitacora" / "export"


def exportar_corrida(run_id: str) -> Path:
    """Crea bitacora/export/<run_id>.zip con todos los archivos de la corrida."""
    run_dir = _RUNS_DIR / run_id
    if not run_dir.exists() or not run_dir.is_dir():
        raise FileNotFoundError(f"No existe la corrida: {run_dir}")

    _EXPORT_DIR.mkdir(parents=True, exist_ok=True)
    zip_path = _EXPORT_DIR / f"{run_id}.zip"

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for archivo in sorted(run_dir.rglob("*")):
            if archivo.is_file():
                zf.write(archivo, arcname=archivo.relative_to(run_dir))

    return zip_path


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Exporta una corrida de bitacora/runs/ a ZIP.")
    p.add_argument("run_id", help="ID de la corrida dentro de bitacora/runs/")
    args = p.parse_args(argv)
    try:
        out = exportar_corrida(args.run_id)
        print(f"✓ Corrida exportada en: {out}")
    except FileNotFoundError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
