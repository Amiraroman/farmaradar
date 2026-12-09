"""Valida un lote de Apify ANTES de limpiarlo. Uso: python src/validar.py datos/lote"""
import json
import math
import sys
from pathlib import Path
from urllib.parse import urlparse

from preparacion import CATEGORIAS, FUENTES, PATRON

DOMINIOS = {"Farmacorp": "farmacorp.com", "Farmacias Chávez": "farmaciaschavez.com.bo"}
ESPERADOS = {(t, c) for t in FUENTES.values() for c in set(CATEGORIAS.values())}
MINIMO_REGISTROS = 10
PRECIO_MAXIMO = 10000


def revisar_registro(r, tienda):
    if not isinstance(r, dict):
        return ["no es un objeto JSON"]
    errores = []
    oferta = r.get("offers") or {}
    try:
        precio = float(oferta.get("price"))
    except (TypeError, ValueError):
        precio = math.nan
    if not (0 < precio <= PRECIO_MAXIMO):
        errores.append(f"precio inválido: {oferta.get('price')!r}")
    if oferta.get("priceCurrency") not in (None, "", "BOB"):
        errores.append(f"moneda distinta de BOB: {oferta.get('priceCurrency')!r}")
    if not str(r.get("name") or "").strip():
        errores.append("nombre vacío")
    url = urlparse(str(r.get("url") or ""))
    host, dominio = url.hostname or "", DOMINIOS[tienda]
    if url.scheme != "https" or not (host == dominio or host.endswith("." + dominio)):
        errores.append(f"URL fuera del dominio de {tienda}: {r.get('url')!r}")
    return errores


def validar_lote(carpeta):
    """Lista de errores; vacía si el lote es válido. No corrige ni descarta nada."""
    errores, vistos, fechas = [], [], set()
    for ruta in sorted(Path(carpeta).glob("*.json")):
        m = PATRON.match(ruta.name)
        if not m or m["fuente"] not in FUENTES or m["cat"] not in CATEGORIAS:
            errores.append(f"{ruta.name}: nombre de archivo no reconocido")
            continue
        tienda = FUENTES[m["fuente"]]
        vistos.append((tienda, CATEGORIAS[m["cat"]]))
        fechas.add(m["fecha"])
        try:
            registros = json.loads(ruta.read_text(encoding="utf-8-sig"))
        except (json.JSONDecodeError, UnicodeDecodeError) as e:
            errores.append(f"{ruta.name}: JSON ilegible ({e})")
            continue
        if not isinstance(registros, list) or len(registros) < MINIMO_REGISTROS:
            errores.append(f"{ruta.name}: se esperan al menos {MINIMO_REGISTROS} registros")
            continue
        for i, r in enumerate(registros):
            errores.extend(f"{ruta.name}, registro {i}: {e}" for e in revisar_registro(r, tienda))
    for tienda, cat in sorted(ESPERADOS - set(vistos)):
        errores.append(f"falta el archivo de {tienda} / {cat}")
    if len(vistos) != len(set(vistos)):
        errores.append("hay más de un archivo para la misma tienda y categoría")
    if len(fechas) > 1:
        errores.append(f"el lote mezcla fechas: {sorted(fechas)}")
    return errores


if __name__ == "__main__":
    carpeta = sys.argv[1] if len(sys.argv) > 1 else "datos/lote"
    errores = validar_lote(carpeta)
    for e in errores[:50]:
        print("ERROR:", e)
    if errores:
        sys.exit(f"Lote rechazado: {len(errores)} error(es) en {carpeta}")
    print(f"Lote válido: {carpeta}")
