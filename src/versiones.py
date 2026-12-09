"""Escribe las versiones usadas en Colab para poder abrir el modelo guardado."""
import json

v = json.load(open("modelo/modelo_metadatos.json", encoding="utf-8"))["versiones"]
print(f"scikit-learn=={v['scikit_learn']}\npandas=={v['pandas']}\nnumpy=={v['numpy']}")
