import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from validar import validar_lote  # noqa: E402

ARCHIVOS = {
    "chavez_medicamentos": "www.farmaciaschavez.com.bo", "chavez_mama-bebe": "www.farmaciaschavez.com.bo",
    "farmacorp_medicamentos": "farmacorp.com", "farmacorp_mama-bebe": "farmacorp.com",
}


def crear_lote(carpeta, cambio=None):
    for nombre, host in ARCHIVOS.items():
        filas = [{"url": f"https://{host}/p/{nombre}-{i}", "name": f"Producto {i}", "offers": {"price": 10 + i}} for i in range(12)]
        if cambio and nombre == "farmacorp_medicamentos":
            cambio(filas[0])
        (carpeta / f"{nombre}_2026-12-07_10-00-00-000.json").write_text(json.dumps(filas), encoding="utf-8")


def test_lote_valido(tmp_path):
    crear_lote(tmp_path)
    assert validar_lote(tmp_path) == []


@pytest.mark.parametrize("cambio", [
    lambda r: r["offers"].update(price=-5),
    lambda r: r["offers"].update(price=0),
    lambda r: r["offers"].update(price="gratis"),
    lambda r: r["offers"].update(priceCurrency="USD"),
    lambda r: r.update(name=" "),
    lambda r: r.update(url="https://otro-sitio.com/p/1"),
])
def test_rechaza_dato_invalido(tmp_path, cambio):
    crear_lote(tmp_path, cambio)
    assert len(validar_lote(tmp_path)) == 1


def test_falta_un_archivo(tmp_path):
    crear_lote(tmp_path)
    next(tmp_path.glob("chavez_mama*")).unlink()
    assert any("falta el archivo" in e for e in validar_lote(tmp_path))
