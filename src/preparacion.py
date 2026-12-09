"""Limpieza y atributos. Código tomado de las celdas 3.1 y 3.2 del cuaderno de Colab.
Si cambias una regla en el cuaderno, cámbiala también aquí y vuelve a entrenar el modelo."""
import json
import re
import unicodedata
from pathlib import Path

import numpy as np
import pandas as pd

PATRON = re.compile(r"^(?P<fuente>[a-z]+)_(?P<cat>.+)_(?P<fecha>\d{4}-\d{2}-\d{2})_(?P<hora>\d{2}-\d{2}-\d{2})")
FUENTES = {"chavez": "Farmacias Chávez", "farmacorp": "Farmacorp"}
CATEGORIAS = {"medicamentos": "medicamentos", "mama-bebe": "mama_bebe", "mamas-bebes": "mama_bebe"}

# 3.1 Funciones auxiliares de texto y atributos
def sin_tildes(s):
    return "".join(c for c in unicodedata.normalize("NFKD", str(s)) if not unicodedata.combining(c))

def normalizar(s):
    s = sin_tildes(s).lower()
    s = re.sub(r"[^a-z0-9.,+% ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()

def a_float(txt):
    return float(str(txt).replace(",", "."))

RE_ML = re.compile(r"(\d+(?:[.,]\d+)?)\s*ml\b")
RE_G  = re.compile(r"(\d+(?:[.,]\d+)?)\s*(kg|gr|g)\b")
RE_MG = re.compile(r"(\d+(?:[.,]\d+)?)\s*(mg|mcg)\b")
RE_UN = re.compile(r"x\s*(\d+)\s*(?:unidades|unidad|unid|uds|und)\b")

FORMAS = [("ampolla", "ampolla"), ("jarabe", "jarabe"), ("suspension", "suspension"), ("tableta", "tableta"),
          ("comprimido", "comprimido"), ("capsula", "capsula"), ("sobre", "sobre"), ("gel", "gel"),
          ("crema", "crema"), ("gotas", "gotas"), ("solucion", "solucion"), ("inyectable", "inyectable"),
          ("polvo", "polvo"), ("ovulo", "ovulo"), ("supositorio", "supositorio"), ("spray", "spray"), ("blister", "blister")]
FORMAS_UNITARIAS = {"tableta", "comprimido", "capsula", "sobre", "ovulo", "supositorio", "blister"}   # las ampollas/plumas se venden por envase

TIPOS_BEBE = [("panal", "panal"), ("toalla", "toallitas"), ("toallita", "toallitas"), ("formula", "formula_leche"),
              ("optipro", "formula_leche"), ("nan ", "formula_leche"), ("nutrilon", "formula_leche"), ("bebelac", "formula_leche"),
              ("sancor", "formula_leche"), ("primalac", "formula_leche"), ("leche", "formula_leche"),
              ("biberon", "biberon_mamadera"), ("mamadera", "biberon_mamadera"), ("tetina", "tetina_chupete"), ("chupete", "tetina_chupete"),
              ("mordedor", "tetina_chupete"), ("shampoo", "higiene"), ("jabon", "higiene"), ("talco", "higiene"), ("crema", "higiene"),
              ("colonia", "higiene"), ("aceite", "higiene"), ("vaso", "accesorios"), ("cepillo", "accesorios"), ("termo", "accesorios"),
              ("prenatal", "suplemento_materno"), ("vitamina", "suplemento_materno")]

def extraer_atributos(nombre, categoria):
    n = normalizar(nombre)
    ml = a_float(RE_ML.search(n).group(1)) if RE_ML.search(n) else np.nan
    g = np.nan
    mg_ = RE_G.search(n)
    if mg_:
        g = a_float(mg_.group(1)) * (1000 if mg_.group(2) == "kg" else 1)
    dosis = np.nan
    md_ = RE_MG.search(n)
    if md_:
        dosis = a_float(md_.group(1)) / (1000 if md_.group(2) == "mcg" else 1)
    un = int(RE_UN.search(n).group(1)) if RE_UN.search(n) else np.nan
    forma = next((v for k, v in FORMAS if k in n), "otro")
    tipo_prod = next((v for k, v in TIPOS_BEBE if k in n + " "), "otro") if categoria == "mama_bebe" else "medicamento"
    unitario = (categoria == "medicamentos") and (forma in FORMAS_UNITARIAS)
    return pd.Series({"forma": forma, "tipo_producto": tipo_prod, "tipo_precio": "unitario" if unitario else "envase",
                      "n_unidades": un, "ml": ml, "g": g, "mg": dosis,
                      "es_generico": int("generico" in n or "lch" in n.split()),
                      "largo_nombre": len(n), "n_palabras": len(n.split())})


# 3.2 Aplanado + reglas de calidad
def aplanar(rec, meta):
    ap = rec.get("additionalProperties") or {}
    extra = {p.get("name"): p.get("value") for p in (ap.get("extraProperties") or [])}
    ofertas = rec.get("offers") or {}
    return {
        "tienda": meta["fuente"], "categoria": meta["categoria"], "fecha_captura": meta["fecha_captura"],
        "archivo_origen": meta["archivo"], "url": rec.get("url"), "nombre": rec.get("name"),
        "descripcion": rec.get("description"), "marca_raw": (rec.get("brand") or {}).get("name"),
        "precio_raw": ofertas.get("price"), "moneda_raw": ofertas.get("priceCurrency"),
        "precio_regular_raw": ap.get("regularPrice"),
        "unidades_publicadas_raw": extra.get("unidades disponibles", rec.get("reviewCount")),
        "scraped_at": rec.get("scrapedAt"),
    }

def preparar_captura(extracciones):
    fecha = extracciones[0][0]["fecha_captura"]
    crudo = []
    for meta, registros in extracciones:
        crudo.extend(aplanar(rec, meta) for rec in registros)
    df = pd.DataFrame(crudo)
    reglas = []
    def log(regla, descripcion, afectadas, accion, filas_despues):
        reglas.append({"fecha_captura": fecha, "regla": regla, "descripcion": descripcion,
                       "filas_afectadas": int(afectadas), "accion": accion, "filas_despues": int(filas_despues)})

    n0 = len(df)
    log("R0", "Filas brutas aplanadas desde JSON", 0, "—", n0)

    # R1 duplicados exactos por (tienda, categoría, URL)
    dup = df.duplicated(["tienda", "categoria", "url"], keep="first")
    df = df[~dup].copy(); log("R1", "URL repetida en la misma extracción", dup.sum(), "Eliminar", len(df))
    # misma URL en dos categorías de la misma tienda
    dup2 = df.duplicated(["tienda", "url"], keep="first")
    df = df[~dup2].copy(); log("R1b", "Misma URL en dos categorías de la misma tienda", dup2.sum(), "Eliminar", len(df))

    # tipos
    df["precio_bob"] = pd.to_numeric(df.precio_raw, errors="coerce")
    df["precio_regular_bob"] = pd.to_numeric(df.precio_regular_raw, errors="coerce")
    df["unidades_publicadas"] = pd.to_numeric(df.unidades_publicadas_raw, errors="coerce")
    df["scraped_at"] = pd.to_datetime(df.scraped_at, errors="coerce", utc=True)

    # R2 precio inválido
    malo = df.precio_bob.isna() | (df.precio_bob <= 0)
    df = df[~malo].copy(); log("R2", "Precio nulo, cero o negativo", malo.sum(), "Excluir", len(df))
    # R4 nombre vacío
    sin_nombre = df.nombre.isna() | (df.nombre.astype(str).str.strip() == "")
    df = df[~sin_nombre].copy(); log("R4", "Nombre vacío", sin_nombre.sum(), "Excluir", len(df))

    # R3 moneda
    df["moneda_inferida"] = df.moneda_raw.isna()
    df["moneda"] = df.moneda_raw.fillna("BOB")
    log("R3", "Moneda vacía → se asume BOB", df.moneda_inferida.sum(), "Imputar y marcar", len(df))
    assert (df.moneda == "BOB").all(), "Hay monedas distintas de BOB: convertir antes de comparar"

    # R5 precio regular inconsistente
    incons = df.precio_regular_bob.notna() & (df.precio_regular_bob < df.precio_bob)
    df.loc[incons, "precio_regular_bob"] = np.nan
    log("R5", "Precio regular menor al vigente", incons.sum(), "Anular precio regular", len(df))
    df["descuento_pct"] = np.where(df.precio_regular_bob.notna() & (df.precio_regular_bob > df.precio_bob),
                                   100 * (1 - df.precio_bob / df.precio_regular_bob), 0.0)
    df.loc[df.tienda != "Farmacias Chávez", ["descuento_pct", "precio_regular_bob"]] = np.nan   # Farmacorp no publica precio regular

    # R9 marca
    sin_marca = df.marca_raw.isna() | (df.marca_raw.astype(str).str.strip() == "")
    df["marca"] = df.marca_raw.fillna("SIN_MARCA").astype(str).str.strip().str.upper().replace("", "SIN_MARCA")
    log("R9", "Marca vacía → SIN_MARCA", sin_marca.sum(), "Imputar", len(df))

    # R8 reviewCount de Chávez = unidades publicadas (ya renombrado)
    log("R8", "reviewCount de Chávez = 'unidades disponibles' → unidades_publicadas", df.unidades_publicadas.notna().sum(), "Renombrar", len(df))

    # identificadores y atributos
    df["id_entidad"] = df.tienda.str[:4].str.lower() + "|" + df.url.str.replace(r"^https?://[^/]+", "", regex=True)
    df["grupo_entidad"] = df.nombre.map(normalizar)
    atributos = df.apply(lambda r: extraer_atributos(r.nombre, r.categoria), axis=1)
    df = pd.concat([df, atributos], axis=1)

    # R6 mismo nombre, URLs distintas
    repetido_nombre = df.duplicated(["tienda", "grupo_entidad"], keep=False)
    log("R6", "Mismo nombre con URLs distintas (se conservan y se agrupan)", repetido_nombre.sum(), "Conservar + agrupar", len(df))

    # precios normalizados
    df["precio_por_unidad_pack"] = np.where(df.n_unidades > 0, df.precio_bob / df.n_unidades, np.nan)
    df["precio_por_100g"] = np.where(df.g > 0, 100 * df.precio_bob / df.g, np.nan)
    df["precio_por_100ml"] = np.where(df.ml > 0, 100 * df.precio_bob / df.ml, np.nan)

    # R7 atípicos (solo marca)
    df["log_precio"] = np.log1p(df.precio_bob)
    def atipico(s):
        q1, q3 = s.quantile([.25, .75]); iqr = q3 - q1
        return (s < q1 - 1.5 * iqr) | (s > q3 + 1.5 * iqr)
    df["es_atipico_precio"] = df.groupby(["tienda", "categoria"], group_keys=False).log_precio.apply(atipico)
    log("R7", "Precio atípico (1.5×IQR en log) por tienda y categoría", df.es_atipico_precio.sum(), "Solo marcar", len(df))

    cols_fin = ["fecha_captura", "tienda", "categoria", "id_entidad", "grupo_entidad", "nombre", "marca", "descripcion",
                "precio_bob", "moneda", "moneda_inferida", "precio_regular_bob", "descuento_pct", "unidades_publicadas",
                "tipo_precio", "forma", "tipo_producto", "n_unidades", "ml", "g", "mg", "es_generico", "largo_nombre", "n_palabras",
                "precio_por_unidad_pack", "precio_por_100g", "precio_por_100ml", "log_precio", "es_atipico_precio",
                "url", "archivo_origen", "scraped_at"]
    return df[cols_fin].reset_index(drop=True), pd.DataFrame(reglas)

def leer_carpeta(carpeta):
    """Devuelve [(metadatos del archivo, registros)] para cada JSON de la carpeta."""
    salida = []
    for ruta in sorted(Path(carpeta).glob("*.json")):
        m = PATRON.match(ruta.name)
        meta = {"fuente": FUENTES[m["fuente"]], "categoria": CATEGORIAS[m["cat"]], "fecha_captura": m["fecha"], "archivo": ruta.name}
        salida.append((meta, json.loads(ruta.read_text(encoding="utf-8-sig"))))
    return salida
