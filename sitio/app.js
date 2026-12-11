'use strict';

const ARCHIVOS = ['metadatos.json', 'predicciones.json', 'resumen_precios.csv', 'pares_equivalentes.csv', 'shap_global.csv'];
const CATEGORIAS = { medicamentos: 'Medicamentos', mama_bebe: 'Mamá y bebé' };
const TIPOS = { envase: 'Envase', unitario: 'Unitario' };
const PARTICIONES = { entrenamiento: 'Entrenamiento', validacion: 'Validación', prueba: 'Prueba', nuevo: 'Nuevo' };
const POR_PAGINA = 10;

const estado = { categoria: 'todas', tienda: 'todas', buscar: '', orden: 'error_pct', asc: false, pagina: 0, soloPrueba: true };
let datos;

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, d = 2) => Number(v).toLocaleString('es-BO', { minimumFractionDigits: d, maximumFractionDigits: d });
const bs = (v) => `Bs ${num(v)}`;
const signo = (v, d = 1) => `${v > 0 ? '+' : ''}${num(v, d)} %`;
const clase = (tienda) => (tienda === 'Farmacorp' ? 'c-corp' : 'c-chavez');
const pasaCategoria = (r) => estado.categoria === 'todas' || r.categoria === estado.categoria;
const pasaTienda = (r) => estado.tienda === 'todas' || r.tienda === estado.tienda;
const fecha = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-BO', { day: 'numeric', month: 'short', year: 'numeric' });

/* ---------- carga ---------- */
function leerCSV(texto) {
  const filas = [];
  let fila = [], campo = '', comillas = false;
  const t = texto.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (comillas) {
      if (c === '"' && t[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') { fila.push(campo); campo = ''; }
    else if (c === '\n') { fila.push(campo.replace(/\r$/, '')); filas.push(fila); fila = []; campo = ''; }
    else campo += c;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  const [cab, ...resto] = filas;
  return resto.filter((f) => f.length === cab.length)
    .map((f) => Object.fromEntries(cab.map((k, i) => [k, f[i] !== '' && !isNaN(f[i]) ? Number(f[i]) : f[i]])));
}


const COLUMNAS = {
  'predicciones.json': ['tienda', 'categoria', 'tipo_precio', 'nombre', 'marca', 'precio_bob', 'precio_predicho', 'error_pct', 'particion'],
  'resumen_precios.csv': ['tienda', 'categoria', 'tipo_precio', 'productos', 'precio_mediana', 'precio_p25', 'precio_p75'],
  'pares_equivalentes.csv': ['categoria', 'producto_chavez', 'precio_chavez', 'precio_farmacorp', 'brecha_pct', 'confianza'],
  'shap_global.csv': ['variable', 'shap_abs_medio'],
};

function interpretar(nombre, texto) {
  const d = nombre.endsWith('.json') ? JSON.parse(texto.replace(/^﻿/, '')) : leerCSV(texto);
  if (nombre === 'metadatos.json') {
    if (!d.valores_indicadores?.length || !d.modelo?.metricas_prueba) throw new Error(`${nombre}: faltan indicadores o métricas`);
    return d;
  }
  if (!Array.isArray(d) || !d.length) throw new Error(`${nombre}: está vacío`);
  const falta = COLUMNAS[nombre].filter((k) => !(k in d[0]));
  if (falta.length) throw new Error(`${nombre}: faltan las columnas ${falta.join(', ')}`);
  return d;
}

function fallo(e) {
  $('#error').hidden = false;
  $('#contenido').hidden = true;
  $('#error-detalle').textContent = e.message;
}

async function cargar() {
  if (!window.Chart) throw new Error('No se pudo cargar la librería Chart.js');
  const [meta, pred, resumen, pares, shap] = await Promise.all(ARCHIVOS.map(async (n) => {
    const r = await fetch(`data/${n}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`No se encontró data/${n}`);
    return interpretar(n, await r.text());
  }));
  datos = { meta, pred, resumen, pares, shap };
  $('#contenido').hidden = false;
  fijos();
  hallazgos();
  pintar();
  enlaceEvidently();
  if (datos.meta.captura_actualizacion) await monitoreo();
}
cargar().catch(fallo);

async function monitoreo() {
  const r = await fetch('data/monitoreo.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('No se encontró data/monitoreo.json');
  const m = await r.json();
  $('#monitoreo').hidden = false;
  $('#monitoreo-datos').innerHTML = [
    ['Productos comunes', m.comunes, `${m.referencia} antes, ${m.actualizacion} ahora`],
    ['Productos nuevos', m.nuevos, 'no estaban en la referencia'],
    ['Productos retirados', m.retirados, 'ya no aparecen'],
    ['Precios que cambiaron', m.precios_subieron + m.precios_bajaron, `${m.precios_subieron} suben, ${m.precios_bajaron} bajan`],
  ].map(tarjetaDato).join('');
}

async function enlaceEvidently() {
  let existe = false;
  try { existe = (await fetch('evidently.html', { method: 'HEAD' })).ok; } catch { /* sin informe */ }
  const htmlEnlace = existe
    ? '<a class="drift-link" href="evidently.html" target="_blank" rel="noopener"><span class="drift-dot" aria-hidden="true"></span>Ver informe de Data Drift (Evidently)</a>'
    : 'Informe de Evidently: pendiente de la captura posterior';
  $('#evidently').innerHTML = htmlEnlace;
  const banner = $('#evidently-banner');
  if (banner && existe) banner.innerHTML = htmlEnlace;
  const heroBanner = $('#evidently-hero');
  if (heroBanner && existe) heroBanner.innerHTML = htmlEnlace;
}

function hallazgos() {
  const { meta, pares, pred } = datos;
  const altos = pares.filter((p) => p.confianza === 'alta');
  const iguales = altos.filter((p) => Math.abs(p.brecha_pct) < 0.05).length;
  const mayor = [...altos].sort((a, b) => Math.abs(b.brecha_pct) - Math.abs(a.brecha_pct))[0];
  const [base, modelo] = meta.modelo.metricas_prueba;
  const mejora = 100 * (1 - modelo.MAE_Bs / base.MAE_Bs);
  const pocos = meta.valores_indicadores.filter((v) => v.I1_n_pares < 5);

  const h = [];
  if (altos.length) h.push(`${iguales} de ${altos.length} productos emparejados tienen el mismo precio en ambas tiendas.`);
  if (mayor && Math.abs(mayor.brecha_pct) >= 0.05) h.push(`La mayor brecha está en ${mayor.producto_chavez}: Farmacorp publica ${signo(mayor.brecha_pct)} frente a Chávez.`);
  h.push(`Chávez muestra descuento en ${meta.valores_indicadores.map((v) => `${num(v.I2_pct_con_descuento, 0)} % de ${CATEGORIAS[v.categoria].toLowerCase()}`).join(' y ')}.`);
  h.push(`El modelo ${mejora >= 0 ? 'reduce' : 'aumenta'} el error absoluto medio en ${num(Math.abs(mejora), 0)} % frente a la línea base, con ${num(modelo['dentro_±20%'], 0)} % de estimaciones dentro de ±20 %.`);

  const r = [];
  if (mayor && Math.abs(mayor.brecha_pct) >= 0.05) r.push('Verificar en las páginas de ambas tiendas los pares con diferencia de precio antes de decidir cambios.');
  if (pocos.length) r.push(`Ampliar la muestra emparejada en ${pocos.map((v) => CATEGORIAS[v.categoria].toLowerCase()).join(' y ')} antes de comparar el nivel de precios.`);
  r.push('Usar la estimación como alerta para revisar productos, no para fijar precios automáticamente.');
  const lejos = pred.filter((p) => p.particion === 'prueba' && Math.abs(p.error_pct) > 50).length;
  if (lejos) r.push(`Revisar presentación y unidad de los ${lejos} productos de prueba que se desvían más de 50 %.`);

  const li = (t) => `<li>${esc(t)}</li>`;
  $('#lista-hallazgos').innerHTML = h.map(li).join('');
  $('#lista-recomendaciones').innerHTML = r.map(li).join('');
}

/* ---------- partes que no dependen de filtros ---------- */
function fijos() {
  const { meta, pred } = datos;
  $('#facts').innerHTML = [
    ['Productos analizados', num(pred.length, 0)],
    ['Marcas distintas', num(new Set(pred.map((p) => p.marca)).size, 0)],
    ['Tiendas', meta.fuentes.length],
    ['Captura publicada', fecha(meta.captura_actualizacion || meta.captura_referencia)],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');

  const c = meta.modelo.caso_individual_shap;
  $('#caso').innerHTML = `<span class="muted">Caso individual</span> <b>${esc(c.producto)}</b>Publicado ${bs(c.real)} · Estimado ${bs(c.predicho)} · ${signo(100 * (c.predicho / c.real - 1))}`;

  $('#formulas').innerHTML = meta.indicadores.map((i) => `<dt>${esc(i.id)} · ${esc(i.nombre)}</dt><dd>${esc(i.formula)}</dd>`).join('');
  $('#limites').innerHTML = meta.limitaciones.map((l) => `<li>${esc(l)}</li>`).join('');
  const sha = /^[0-9a-f]{7,40}$/i.test(meta.commit) ? meta.commit.slice(0, 7) : 'pendiente';
  $('#fuentes').innerHTML = `
    <p>${meta.fuentes.map((f) => `<a href="${esc(f.sitio)}" target="_blank" rel="noopener">${esc(f.tienda)}</a>`).join(' · ')}</p>
    <p><b>Extracción:</b> ${esc(meta.extraccion.herramienta)} (${esc(meta.extraccion.actor)})</p>
    <p><b>Unidades:</b> ${esc(meta.unidades)}</p>
    <p><b>Periodo:</b> ${fecha(meta.captura_referencia)}${meta.captura_actualizacion ? ` a ${fecha(meta.captura_actualizacion)}` : ' (una sola captura)'}</p>
    <p id="evidently"></p>
    <p><b>Captura posterior:</b> ${meta.captura_actualizacion ? fecha(meta.captura_actualizacion) : 'pendiente'}</p>
    <p><b>Generado:</b> ${new Date(meta.generado_utc).toLocaleString('es-BO', { timeZone: 'America/La_Paz' })} (hora de Bolivia)<br><b>Commit:</b> ${sha}</p>`;
}

/* ---------- vista actual ---------- */
const filtrados = () => datos.pred.filter((p) => pasaCategoria(p) && pasaTienda(p));
const mediana = (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const tiendasVisibles = () => ['Farmacorp', 'Farmacias Chávez'].filter((t) => pasaTienda({ tienda: t }));
const tarjetaDato = ([titulo, valor, nota]) => `<div class="stat cambio"><span>${titulo}</span><strong>${valor}</strong><small>${nota}</small></div>`;

function resumenVivo() {
  const f = filtrados();
  const envases = f.filter((p) => p.tipo_precio === 'envase'), unitarios = f.filter((p) => p.tipo_precio === 'unitario');
  const med = (l) => (l.length ? bs(mediana(l.map((p) => p.precio_bob))) : '—');
  $('#estado-filtro').textContent = `Mostrando ${f.length} de ${datos.pred.length} productos`;
  $('#stats').innerHTML = [
    ['Productos', num(f.length, 0), 'en la selección'],
    ['Marcas', num(new Set(f.map((p) => p.marca)).size, 0), 'distintas'],
    ['Precio mediano por envase', med(envases), `${envases.length} productos`],
    ['Precio mediano unitario', med(unitarios), `${unitarios.length} productos`],
  ].map(tarjetaDato).join('');
}

function metricas() {
  const f = filtrados().filter((p) => p.particion === 'prueba');
  const total = estado.categoria === 'todas' && estado.tienda === 'todas';
  const [base] = datos.meta.modelo.metricas_prueba;
  const err = f.map((p) => Math.abs(p.precio_predicho - p.precio_bob));
  const rel = f.map((p, i) => (100 * err[i]) / p.precio_bob);
  const ref = (k, formato) => (total ? `Línea base: ${formato(base[k])}` : 'en la selección');
  const pct = (v) => `${num(v, 1)} %`;
  $('#modelo-resumen').textContent = `${datos.meta.modelo.nombre} estima el precio publicado. Las cifras se calculan sobre los productos de prueba de la selección; la línea base se muestra para el total. Muestra pequeña: resultados indicativos.`;
  $('#metricas').innerHTML = [
    ['Productos de prueba', num(f.length, 0), `de ${datos.meta.modelo.n_prueba}`],
    ['Error absoluto medio', f.length ? bs(err.reduce((a, b) => a + b, 0) / f.length) : '—', ref('MAE_Bs', bs)],
    ['Error porcentual mediano', f.length ? pct(mediana(rel)) : '—', ref('MdAPE_%', pct)],
    ['Dentro de ±20 %', f.length ? pct((100 * rel.filter((r) => r <= 20).length) / f.length) : '—', ref('dentro_±20%', pct)],
  ].map(tarjetaDato).join('');
}

function graficoMarcas() {
  const conteo = {};
  filtrados().filter((p) => p.marca !== 'SIN_MARCA').forEach((p) => { (conteo[p.marca] ??= {})[p.tienda] = (conteo[p.marca][p.tienda] || 0) + 1; });
  const suma = (m) => Object.values(conteo[m]).reduce((a, b) => a + b, 0);
  const top = Object.keys(conteo).sort((a, b) => suma(b) - suma(a) || a.localeCompare(b)).slice(0, 8);
  crear('marcas', {
    type: 'bar',
    data: { labels: top, datasets: tiendasVisibles().map((t) => ({ label: t, data: top.map((m) => conteo[m][t] || 0), backgroundColor: color(t), borderColor: css('--surface'), borderWidth: 1, borderRadius: 2 })) },
    options: { indexAxis: 'y', scales: { x: { stacked: true, ticks: { precision: 0 } }, y: { stacked: true, grid: { display: false }, ticks: { autoSkip: false } } }, plugins: { legend: { position: 'bottom', labels: { usePointStyle: true } } } },
  });
}

function graficoTramos() {
  const tramos = [['< 5', 0, 5], ['5–20', 5, 20], ['20–50', 20, 50], ['50–100', 50, 100], ['100–200', 100, 200], ['≥ 200', 200, Infinity]];
  const f = filtrados();
  crear('tramos', {
    type: 'bar',
    data: {
      labels: tramos.map((t) => t[0]),
      datasets: tiendasVisibles().map((t) => {
        const l = f.filter((p) => p.tienda === t);
        return { label: t, data: tramos.map(([, a, b]) => (l.length ? (100 * l.filter((p) => p.precio_bob >= a && p.precio_bob < b).length) / l.length : 0)), backgroundColor: color(t), borderColor: css('--surface'), borderWidth: 1, borderRadius: 2 };
      }),
    },
    options: {
      scales: { x: { grid: { display: false }, title: { display: true, text: 'Precio publicado (Bs)' } }, y: { beginAtZero: true, ticks: { callback: (v) => `${v} %` } } },
      plugins: { legend: { position: 'bottom', labels: { usePointStyle: true } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${num(c.raw, 1)} %` } } },
    },
  });
}

/* ---------- indicadores ---------- */
function indicadores() {
  const filas = datos.meta.valores_indicadores.filter(pasaCategoria);
  const tarjeta = (titulo, valor, detalle) => `<article class="card kpi cambio"><h3>${titulo}</h3>${filas.map((f) => `
    <div class="kpi-row"><span>${CATEGORIAS[f.categoria]}<small>${detalle(f)}</small></span><strong>${valor(f)}</strong></div>`).join('')}</article>`;
  const opc = (v, f) => (v == null ? '—' : f(v));
  $('#kpis').innerHTML =
    tarjeta('Razón de precios Farmacorp / Chávez', (f) => opc(f.I1_razon_precios_mediana, (v) => `${num(v)}×`),
      (f) => `mediana de ${f.I1_n_pares} ${f.I1_n_pares === 1 ? 'par' : 'pares'}${f.I1_n_pares < 5 ? ' <br><em class="flag">muestra insuficiente para generalizar</em>' : ''}`) +
    tarjeta('Productos con descuento visible en Chávez', (f) => opc(f.I2_pct_con_descuento, (v) => `${num(v, 0)} %`),
      (f) => `base: ${f.I2_n_base} productos`) +
    tarjeta('Cobertura del emparejamiento', (f) => opc(f.I3_cobertura_emparejamiento_pct, (v) => `${num(v, 0)} %`),
      (f) => `de ${f.I3_n_productos_chavez} productos de Chávez`);
}

/* ---------- gráficos (Chart.js) ---------- */
const graficos = {};
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const color = (tienda) => css(tienda === 'Farmacorp' ? '--corp' : '--chavez');
const esMarca = (v) => [1, 2, 5].includes(Number((v / 10 ** Math.floor(Math.log10(v))).toFixed(6)));
const logTicks = { callback: (v) => (esMarca(v) ? num(v, v < 1 ? 1 : 0) : ''), maxRotation: 0, autoSkip: false };

function crear(id, config) {
  graficos[id]?.destroy();
  Chart.defaults.color = css('--ink-2');
  Chart.defaults.borderColor = css('--grid');
  Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
  config.options = { maintainAspectRatio: false, animation: { duration: 300 }, ...config.options };
  graficos[id] = new Chart(document.getElementById(id), config);
}

function rangos() {
  Object.keys(graficos).filter((k) => k.startsWith('rango-')).forEach((k) => { graficos[k].destroy(); delete graficos[k]; });
  const grupos = {};
  datos.resumen.filter((r) => pasaCategoria(r) && pasaTienda(r)).forEach((r) => (grupos[`${r.categoria}-${r.tipo_precio}`] ??= []).push(r));
  const claves = Object.keys(grupos).sort();
  $('#rangos').innerHTML = claves.map((k) => {
    const [cat, tipo] = k.split('-');
    return `<div class="range-group"><h3>${CATEGORIAS[cat]} · precio ${TIPOS[tipo].toLowerCase()}</h3>
      <div class="lienzo" style="height:${grupos[k].length * 38 + 34}px"><canvas id="rango-${k}" role="img" aria-label="${grupos[k].map((r) => `${r.tienda}: mediana ${bs(r.precio_mediana)}`).join('; ')}"></canvas></div></div>`;
  }).join('') || '<p class="muted">Sin datos para este filtro.</p>';
  claves.forEach((k) => {
    const g = grupos[k];
    const puntoMediana = {
      id: 'mediana',
      afterDatasetsDraw(ch) {
        const { ctx, scales: { x } } = ch;
        ch.getDatasetMeta(0).data.forEach((barra, i) => {
          ctx.save();
          ctx.beginPath();
          ctx.arc(x.getPixelForValue(g[i].precio_mediana), barra.y, 7, 0, 2 * Math.PI);
          ctx.fillStyle = color(g[i].tienda);
          ctx.strokeStyle = css('--surface');
          ctx.lineWidth = 2;
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        });
      },
    };
    crear(`rango-${k}`, {
      type: 'bar',
      data: {
        labels: g.map((r) => `${r.tienda.replace('Farmacias ', '')} (${r.productos})`),
        datasets: [{ data: g.map((r) => [r.precio_p25, r.precio_p75]), backgroundColor: g.map((r) => `${color(r.tienda)}55`), barThickness: 11, borderRadius: 2, borderSkipped: false }],
      },
      options: {
        indexAxis: 'y',
        scales: {
          x: { type: 'logarithmic', min: Math.min(...g.map((r) => r.precio_p25)) * 0.7, max: Math.max(...g.map((r) => r.precio_p75)) * 1.3, ticks: logTicks },
          y: { grid: { display: false }, afterFit: (e) => { e.width = 112; } },
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c) => { const r = g[c.dataIndex]; return [`Mediana ${bs(r.precio_mediana)}`, `Mitad central ${bs(r.precio_p25)} – ${bs(r.precio_p75)}`]; } } },
        },
      },
      plugins: [puntoMediana],
    });
  });
}

function pares() {
  const filas = datos.pares.filter((p) => p.confianza === 'alta' && pasaCategoria(p)).sort((a, b) => b.brecha_pct - a.brecha_pct);
  const iguales = filas.filter((p) => Math.abs(p.brecha_pct) < 0.05).length;
  const caros = filas.filter((p) => p.brecha_pct >= 0.05).length;
  const baratos = filas.length - iguales - caros;
  $('#pares-resumen').textContent = `${filas.length} ${filas.length === 1 ? 'par' : 'pares'} de confianza alta (cambian con la categoría, no con la tienda): ${iguales} al mismo precio, ${caros} con Farmacorp más caro y ${baratos} con Farmacorp más barato.`;
  $('#lista-pares').innerHTML = filas.map((p) => {
    const dif = Math.abs(p.brecha_pct) >= 0.05;
    return `<article class="par cambio">
      <span class="gap ${dif ? 'dif' : ''}">${dif ? `Farmacorp ${signo(p.brecha_pct)}` : 'Mismo precio'}</span>
      <b>${esc(p.producto_chavez)}</b>
      <small>${CATEGORIAS[p.categoria]}${p.nota ? ` · ${esc(p.nota)}` : ''}</small>
      <div class="precios">
        <div><small><i class="k k-corp"></i>Farmacorp</small>${bs(p.precio_farmacorp)}</div>
        <div><small><i class="k k-chavez"></i>Chávez</small>${bs(p.precio_chavez)}</div>
      </div>
    </article>`;
  }).join('') || '<p class="muted">Sin pares para esta categoría.</p>';
}

function dispersion() {
  const filas = datos.pred.filter((p) => pasaCategoria(p) && pasaTienda(p) && (!estado.soloPrueba || p.particion === 'prueba'));
  $('#disp-n').textContent = filas.length
    ? `${filas.length} productos${estado.soloPrueba ? ' que el modelo no vio al entrenar' : '. Incluye datos de entrenamiento: el ajuste se ve mejor de lo que es'}.`
    : 'Sin datos para este filtro.';
  const valores = filas.flatMap((p) => [p.precio_bob, p.precio_predicho]);
  const min = filas.length ? Math.min(...valores) * 0.8 : 0.1, max = filas.length ? Math.max(...valores) * 1.25 : 1000;
  const eje = (titulo) => ({ type: 'logarithmic', min, max, ticks: logTicks, title: { display: true, text: titulo } });
  crear('dispersion', {
    type: 'scatter',
    data: {
      datasets: [
        ...['Farmacorp', 'Farmacias Chávez'].map((t) => ({
          data: filas.filter((p) => p.tienda === t).map((p) => ({ x: p.precio_bob, y: p.precio_predicho, p })),
          backgroundColor: color(t), borderColor: css('--surface'), borderWidth: 1.5, pointRadius: 5, pointHoverRadius: 7,
        })),
        { type: 'line', data: [{ x: min, y: min }, { x: max, y: max }], borderColor: css('--ink-2'), borderWidth: 1, borderDash: [4, 4], pointRadius: 0, pointHitRadius: 0 },
      ],
    },
    options: {
      scales: { x: eje('Precio publicado (Bs, log)'), y: eje('Precio estimado (Bs, log)') },
      plugins: {
        legend: { display: false },
        tooltip: { filter: (c) => Boolean(c.raw.p), callbacks: { label: (c) => { const p = c.raw.p; return [p.nombre.slice(0, 40), p.tienda, `Publicado ${bs(p.precio_bob)}`, `Estimado ${bs(p.precio_predicho)} (${signo(p.error_pct)})`]; } } },
      },
    },
  });
}

function nombreVariable(v) {
  const fijas = {
    n_palabras: 'Palabras en el nombre', largo_nombre: 'Longitud del nombre', es_generico: 'Es genérico',
    mg: 'Dosis (mg)', missingindicator_mg: 'Dosis no indicada',
  };
  if (fijas[v]) return fijas[v];
  const prefijos = { tipo_precio_: 'Precio', tipo_producto_: 'Tipo', categoria_: 'Categoría', forma_: 'Forma', marca_: 'Marca', tienda_: 'Tienda' };
  const p = Object.keys(prefijos).find((k) => v.startsWith(k));
  if (!p) return v;
  const resto = v.slice(p.length);
  return `${prefijos[p]}: ${(CATEGORIAS[resto] || resto.replace(/_/g, ' ')).toLowerCase()}`;
}

function barrasShap() {
  const filas = datos.shap.slice(0, 10);
  crear('shap', {
    type: 'bar',
    data: { labels: filas.map((f) => nombreVariable(f.variable)), datasets: [{ data: filas.map((f) => f.shap_abs_medio), backgroundColor: css('--chavez'), borderRadius: 2, barThickness: 14 }] },
    options: {
      indexAxis: 'y',
      scales: { x: { beginAtZero: true }, y: { grid: { display: false }, ticks: { autoSkip: false } } },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `SHAP medio ${num(c.raw, 3)}` } } },
    },
  });
}

/* ---------- tabla ---------- */
const normal = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function tabla() {
  const q = normal(estado.buscar.trim());
  const filas = datos.pred.filter((p) => pasaCategoria(p) && pasaTienda(p) && (!q || normal(`${p.nombre} ${p.marca}`).includes(q)));
  const k = estado.orden;
  filas.sort((a, b) => {
    const va = k === 'error_pct' ? Math.abs(a[k]) : a[k], vb = k === 'error_pct' ? Math.abs(b[k]) : b[k];
    return (typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb), 'es')) * (estado.asc ? 1 : -1);
  });
  const paginas = Math.max(1, Math.ceil(filas.length / POR_PAGINA));
  estado.pagina = Math.min(estado.pagina, paginas - 1);
  $('#filas').innerHTML = filas.slice(estado.pagina * POR_PAGINA, (estado.pagina + 1) * POR_PAGINA).map((p) => `
    <tr>
      <td><a href="${/^https:\/\//.test(p.url) ? esc(p.url) : '#'}" target="_blank" rel="noopener">${esc(p.nombre)}</a><br><span class="muted small">${esc(p.marca)}</span></td>
      <td class="nowrap"><i class="k ${p.tienda === 'Farmacorp' ? 'k-corp' : 'k-chavez'}"></i>${esc(p.tienda)}</td>
      <td>${TIPOS[p.tipo_precio]}</td>
      <td class="num">${bs(p.precio_bob)}</td>
      <td class="num">${bs(p.precio_predicho)}</td>
      <td class="num">${signo(p.error_pct)}</td>
      <td>${PARTICIONES[p.particion]}</td>
    </tr>`).join('') || '<tr><td colspan="7" class="muted">No hay productos que coincidan.</td></tr>';
  $('#conteo').textContent = `${filas.length} productos`;
  $('#pagina').textContent = `Página ${estado.pagina + 1} de ${paginas}`;
  $('#ant').disabled = estado.pagina === 0;
  $('#sig').disabled = estado.pagina >= paginas - 1;
  document.querySelectorAll('th[data-k]').forEach((th) => th.setAttribute('aria-sort', th.dataset.k === k ? (estado.asc ? 'ascending' : 'descending') : 'none'));
}

const VISTAS = ['inicio', 'precios', 'modelo', 'productos', 'metodo'];
const vistaActual = () => (VISTAS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'inicio');

/* Solo se dibuja la pestaña visible: Chart.js necesita que el lienzo tenga tamaño. */
function pintar() {
  const v = vistaActual();
  document.querySelectorAll('.vista').forEach((s) => { s.hidden = s.dataset.vista !== v; });
  document.querySelectorAll('.tabs a').forEach((a) => (a.hash === `#${v}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  $('#filtros').hidden = v === 'metodo';
  if (!datos) return;
  resumenVivo();
  if (v === 'inicio') { indicadores(); graficoMarcas(); graficoTramos(); }
  if (v === 'precios') { rangos(); pares(); }
  if (v === 'modelo') { metricas(); dispersion(); barrasShap(); }
  if (v === 'productos') tabla();
}
addEventListener('hashchange', () => { pintar(); scrollTo(0, 0); });

/* ---------- eventos ---------- */
['categoria', 'tienda'].forEach((clave) => {
  const grupo = $(`#f-${clave}`);
  grupo.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    estado[clave] = b.dataset.v;
    estado.pagina = 0;
    grupo.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
    pintar();
  });
});
$('#solo-prueba').addEventListener('change', (e) => { estado.soloPrueba = e.target.checked; if (datos) dispersion(); });
$('#buscar').addEventListener('input', (e) => { estado.buscar = e.target.value; estado.pagina = 0; if (datos) tabla(); });
$('#ant').addEventListener('click', () => { estado.pagina--; tabla(); });
$('#sig').addEventListener('click', () => { estado.pagina++; tabla(); });

document.querySelectorAll('th[data-k]').forEach((th) => {
  th.innerHTML = `<button type="button">${th.textContent} ↕</button>`;
  th.addEventListener('click', () => {
    estado.asc = estado.orden === th.dataset.k ? !estado.asc : true;
    estado.orden = th.dataset.k;
    if (datos) tabla();
  });
});

function tema(oscuro) {
  document.documentElement.dataset.theme = oscuro ? 'dark' : 'light';
  $('#tema').textContent = oscuro ? 'Modo claro' : 'Modo oscuro';
}
let guardado = null;
try { guardado = localStorage.getItem('tema'); } catch { /* sin almacenamiento */ }
tema(guardado === 'dark');
$('#tema').addEventListener('click', () => {
  const oscuro = document.documentElement.dataset.theme !== 'dark';
  tema(oscuro);
  pintar();
  try { localStorage.setItem('tema', oscuro ? 'dark' : 'light'); } catch { /* sin almacenamiento */ }
});
