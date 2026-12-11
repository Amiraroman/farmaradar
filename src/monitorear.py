"""Compara la captura de referencia con la actualización: cobertura, precios e informe de Evidently."""
import warnings
import pandas as pd
from evidently import DataDefinition, Dataset, Report
from evidently.presets import DataDriftPreset

NUMERICAS = ["precio_bob", "n_unidades", "ml", "g", "mg"]
CATEGORICAS = ["tienda", "categoria", "marca", "forma", "tipo_producto", "tipo_precio"]


def comparar(ref, upd):
    comunes = set(ref.id_entidad) & set(upd.id_entidad)
    m = ref[["id_entidad", "tienda", "categoria", "nombre", "precio_bob"]].merge(
        upd[["id_entidad", "precio_bob"]], on="id_entidad", suffixes=("_ref", "_upd"))
    m["cambio_pct"] = 100 * (m.precio_bob_upd / m.precio_bob_ref - 1)
    cobertura = pd.concat([ref.groupby(["tienda", "categoria"]).size().rename("referencia"),
                           upd.groupby(["tienda", "categoria"]).size().rename("actualizacion")],
                          axis=1).fillna(0).astype(int).reset_index()
    resumen = {
        "referencia": len(ref), "actualizacion": len(upd), "comunes": len(comunes),
        "nuevos": len(set(upd.id_entidad) - comunes), "retirados": len(set(ref.id_entidad) - comunes),
        "precios_subieron": int((m.cambio_pct > 0.05).sum()), "precios_bajaron": int((m.cambio_pct < -0.05).sum()),
        "cobertura": cobertura.to_dict(orient="records"),
    }
    return resumen, m


def informe_evidently(ref, upd, destino):
    # Evidently no puede comparar una columna completamente vacía en alguna de las dos capturas
    num = [c for c in NUMERICAS if ref[c].notna().any() and upd[c].notna().any()]
    definicion = DataDefinition(numerical_columns=num, categorical_columns=CATEGORICAS)
    a_dataset = lambda d: Dataset.from_pandas(d[num + CATEGORICAS].reset_index(drop=True), data_definition=definicion)
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", category=RuntimeWarning)
        Report([DataDriftPreset()]).run(a_dataset(upd), a_dataset(ref)).save_html(str(destino))