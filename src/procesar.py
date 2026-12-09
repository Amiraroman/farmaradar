"""Valida el lote, lo prepara, aplica el modelo guardado y genera el sitio en _sitio/."""
import json
import os
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from monitorear import comparar, informe_evidently
from preparacion import leer_carpeta, preparar_captura
from validar import validar_lote

CSV = {"index": False, "encoding": "utf-8-sig"}


def calcular_pares(lote, revisados):
    """Pares revisados en Colab, con los precios del lote actual."""
    precios = lote.drop_duplicates(["tienda", "nombre"]).set_index(["tienda", "nombre"]).precio_bob
    filas = []
    for p in revisados[revisados.revision_manual.astype(str).str.lower() == "si"].to_dict(orient="records"):
        c, f = ("Farmacias Chávez", p["producto_chavez"]), ("Farmacorp", p["producto_farmacorp"])
        if c in precios.index and f in precios.index:
            razon = float(precios[f] / precios[c])
            filas.append({**p, "precio_chavez": float(precios[c]), "precio_farmacorp": float(precios[f]),
                          "razon_precio": razon, "brecha_pct": 100 * (razon - 1)})
    return pd.DataFrame(filas, columns=revisados.columns)


def indicadores(d, pares):
    salida = []
    for cat in sorted(d.categoria.unique()):
        p = pares[(pares.categoria == cat) & (pares.confianza == "alta")]
        c = d[(d.tienda == "Farmacias Chávez") & (d.categoria == cat)]
        salida.append({
            "categoria": cat,
            "I1_razon_precios_mediana": float(p.razon_precio.median()) if len(p) else None, "I1_n_pares": len(p),
            "I2_pct_con_descuento": float(100 * (c.descuento_pct > 0).mean()) if len(c) else None, "I2_n_base": len(c),
            "I3_cobertura_emparejamiento_pct": float(100 * len(p) / len(c)) if len(c) else None,
            "I3_n_productos_chavez": len(c)})
    return salida


def main(raiz=Path(".")):
    for carpeta in ["datos/referencia", "datos/lote"]:
        errores = validar_lote(raiz / carpeta)
        if errores:
            sys.exit("\n".join(errores[:50]) + f"\n{carpeta} rechazado: no se genera el sitio")

    ref, _ = preparar_captura(leer_carpeta(raiz / "datos/referencia"))
    lote, reglas = preparar_captura(leer_carpeta(raiz / "datos/lote"))
    fecha_ref, fecha_lote = ref.fecha_captura.iloc[0], lote.fecha_captura.iloc[0]
    if fecha_lote < fecha_ref:
        sys.exit("El lote es anterior a la referencia")

    info_modelo = json.loads((raiz / "modelo/modelo_metadatos.json").read_text(encoding="utf-8"))
    modelo = joblib.load(raiz / "modelo/modelo_precios.joblib")
    colab = pd.read_csv(raiz / "modelo/predicciones.csv", encoding="utf-8-sig")

    pred = lote[["id_entidad", "tienda", "categoria", "tipo_precio", "nombre", "marca", "precio_bob", "url"]].copy()
    pred["precio_predicho"] = np.clip(np.expm1(modelo.predict(lote[info_modelo["predictoras"]])), 0, None).round(2)
    pred["error_pct"] = (100 * (pred.precio_predicho - pred.precio_bob) / pred.precio_bob).round(1)
    pred["particion"] = pred.id_entidad.map(colab.set_index("id_entidad").particion).fillna("nuevo")
    pred["captura"] = fecha_lote

    sitio = raiz / "_sitio"
    shutil.rmtree(sitio, ignore_errors=True)
    shutil.copytree(raiz / "sitio", sitio)
    data, evid = sitio / "data", raiz / "_evidencias"
    data.mkdir(exist_ok=True)
    evid.mkdir(exist_ok=True)

    revisados = pd.read_csv(raiz / "modelo/pares_equivalentes.csv", encoding="utf-8-sig")
    pares = calcular_pares(lote, revisados)
    pred.to_json(data / "predicciones.json", orient="records", force_ascii=False)
    pares.to_csv(data / "pares_equivalentes.csv", **CSV)
    lote.groupby(["tienda", "categoria", "tipo_precio"]).agg(
        productos=("id_entidad", "nunique"), precio_mediana=("precio_bob", "median"),
        precio_p25=("precio_bob", lambda s: s.quantile(.25)), precio_p75=("precio_bob", lambda s: s.quantile(.75))
    ).round(2).reset_index().to_csv(data / "resumen_precios.csv", **CSV)
    shutil.copy(raiz / "modelo/shap_global.csv", data / "shap_global.csv")

    meta = json.loads((raiz / "modelo/metadatos.json").read_text(encoding="utf-8"))
    meta.update({
        "generado_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "commit": os.environ.get("GITHUB_SHA", "local"),
        "captura_referencia": fecha_ref,
        "captura_actualizacion": fecha_lote if fecha_lote > fecha_ref else None,
        "valores_indicadores": indicadores(lote, pares),
    })
    (data / "metadatos.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    reglas.to_csv(evid / "reglas_calidad.csv", **CSV)
    lote.to_csv(evid / f"precios_preparados_{fecha_lote}.csv", **CSV)

    if fecha_lote > fecha_ref:
        resumen, cambios = comparar(ref, lote)
        (data / "monitoreo.json").write_text(json.dumps(resumen, ensure_ascii=False, indent=2), encoding="utf-8")
        cambios.to_csv(evid / "cambios_precio.csv", **CSV)
        informe_evidently(ref, lote, sitio / "evidently.html")
        print("Monitoreo:", {k: v for k, v in resumen.items() if k != "cobertura"})
    else:
        m = pred.merge(colab[["id_entidad", "precio_predicho"]], on="id_entidad", suffixes=("", "_colab"))
        distintos = int((~np.isclose(m.precio_predicho, m.precio_predicho_colab, atol=0.02)).sum())
        print(f"Contraste con Colab: {len(m)} productos comunes de {len(colab)}, {distintos} predicciones distintas")
    print(f"Sitio generado con {len(pred)} productos (captura {fecha_lote})")


if __name__ == "__main__":
    main()
