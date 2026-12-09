import { mapPage, mountMap } from './mapa.mjs';
import { backupPanel, bindBackup } from './backup.mjs';
import { bindOrders, newOrderLink, ordersPage } from './ordens.mjs';
import {
  bindMaintenance,
  maintenancePage,
  reviewAlerts,
  reviewsDue,
} from './manutencao.mjs';

let disposeMap;

// Catálogo servido pelo Spring Boot. Indicadores demonstrativos.
let INITIAL_PUMPS = [];
const NAV = [
  { id: 'inicio', label: 'Início', icon: 'home' },
  { id: 'bombas', label: 'Bombas', icon: 'pump' },
  { id: 'mapa', label: 'Mapa', icon: 'map' },
  { id: 'manutencao', label: 'Manutenção', icon: 'calendar' },
  { id: 'ordens', label: 'Ordens de serviço', icon: 'file' },
  { id: 'graficos', label: 'Gráficos', icon: 'chart' },
  { id: 'relatorios', label: 'Relatórios', icon: 'file' },
  { id: 'alertas', label: 'Alertas', icon: 'bell' },
  { id: 'configuracoes', label: 'Configurações', icon: 'settings' },
];
const MOBILE_NAV = ['inicio', 'bombas', 'mapa', 'relatorios', 'configuracoes'];
const app = document.getElementById('app-content');
const state = {
  pumps: INITIAL_PUMPS.map((p) => ({ ...p, trend: [...p.trend] })),
  history: [81, 80, 83, 81, 82, 80, 78],
  overallHealth: 78,
  route: 'inicio',
  search: '',
  filter: 'todos',
  sort: 'original',
  alertAcknowledged: false,
  lastUpdated: new Date(),
  settings: { notifications: true },
  toastTimer: null,
};

const $ = (s, root = document) => root.querySelector(s);
const ico = (name, className = 'icon') =>
  `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const fmt = (value, dec = 0) =>
  Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
const safe = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const dateShort = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' })
    .format(d)
    .replace('.', '');
};
const updatedAt = () =>
  new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(state.lastUpdated);
function statusFor(health) {
  if (health >= 85) return { label: 'Estável', key: 'good', color: '#12b76a' };
  if (health >= 70) return { label: 'Operando', key: 'operating', color: '#088bd6' };
  if (health >= 50) return { label: 'Atenção', key: 'warn', color: '#f3a013' };
  return { label: 'Crítico', key: 'critical', color: '#c42a36' };
}
function summary() {
  const pumps = state.pumps;
  return {
    total: pumps.length,
    operational: pumps.filter((p) => p.health >= 70).length,
    attention: pumps.filter((p) => p.health >= 50 && p.health < 70).length,
    critical: pumps.filter((p) => p.health < 50).length,
    stable: pumps.filter((p) => p.health >= 85).length,
  };
}
function gauge(pct, variant = 'small') {
  const color = statusFor(pct).color;
  return `<div class="gauge gauge--${variant}" role="img" aria-label="Saúde: ${pct}%" style="--percent:${pct}%;--gauge-color:${color}"><span>${pct}%</span></div>`;
}
function progress(pct) {
  return `<div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Saúde" style="--percent:${pct}%;--progress-color:${statusFor(pct).color}"><span></span></div>`;
}
function pill(pump) {
  const status = statusFor(pump.health);
  return `<span class="status-pill ${status.key}">${status.label}</span>`;
}
function pumpImg(p, className = '') {
  return `<img class="${className}" src="${p.image}" data-fallback="${p.fallback}" loading="lazy" alt="Equipamento: ${safe(p.name)}">`;
}
function metric(label, value) {
  return `<div class="metric"><small>${label}</small><strong>${value}</strong></div>`;
}
function pumpCard(p) {
  return `<article class="pump-card surface" data-pump="${p.id}">
    <a class="pump-product" href="/equipamento.html?bomba=${encodeURIComponent(p.id)}" aria-label="Abrir ${safe(p.name)}">${pumpImg(p)}</a>
    <div class="pump-identity"><div class="pump-description"><h3><a href="/equipamento.html?bomba=${encodeURIComponent(p.id)}">${safe(p.name)}</a></h3><p>${safe(p.short)}</p>${pill(p)}</div>${gauge(p.health)}</div>
    ${progress(p.health)}
    <div class="pump-metrics">${metric('Vazão', `${fmt(p.flow)} m³/h`)}${metric('Pressão', `${fmt(p.pressure, 1)} bar`)}${metric('Temperatura', `${fmt(p.temp)} °C`)}</div>
    <button class="primary-btn" data-action="details" data-id="${p.id}" type="button">Histórico e detalhes</button>
    ${p.exampleLocation ? '' : `<div class="map-actions"><a class="text-action" href="#cadastro?bomba=${encodeURIComponent(p.id)}">Editar bomba</a><a class="text-action" href="#manutencao?bomba=${encodeURIComponent(p.id)}">Manutenção</a></div>`}
  </article>`;
}
function filteredPumps() {
  const term = state.search.trim().toLocaleLowerCase('pt-BR');
  let items = state.pumps.filter((p) => {
    const matchesSearch = `${p.name} ${p.short} ${statusFor(p.health).label}`
      .toLocaleLowerCase('pt-BR')
      .includes(term);
    const status = statusFor(p.health).key;
    const matchesFilter =
      state.filter === 'todos' ||
      (state.filter === 'operacao' && ['good', 'operating'].includes(status)) ||
      (state.filter === 'atencao' && status === 'warn') ||
      (state.filter === 'critico' && status === 'critical');
    return matchesSearch && matchesFilter;
  });
  if (state.sort === 'low') items = items.sort((a, b) => a.health - b.health);
  if (state.sort === 'high') items = items.sort((a, b) => b.health - a.health);
  if (state.sort === 'az')
    items = items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return items;
}
function pumpList() {
  const pumps = filteredPumps();
  return pumps.length
    ? pumps.map(pumpCard).join('')
    : `<div class="empty-state surface">${ico('search')}<h3>Nenhuma bomba encontrada</h3><p>Tente outro nome ou ajuste o filtro selecionado.</p><button type="button" class="secondary-btn" data-action="clear-filters">Limpar pesquisa e filtros</button></div>`;
}
function demoStrip() {
  return `<div class="demo-strip"><span class="demo-label">${ico('info')} Dados demonstrativos, não são leituras reais</span><span class="updated">${ico('clock')} ${safe(updatedAt())}</span></div>`;
}
function hero() {
  const s = summary();
  return `<section class="hero surface" aria-label="Avaliação geral das bombas">
    <div><h1 class="hero-title">Avaliação Geral</h1><p class="hero-sub">Saúde geral do sistema de bombas</p></div>
    <div class="hero-health">${gauge(state.overallHealth, 'large')}</div>
    <div class="hero-message"><h3>${state.overallHealth >= 70 ? 'Sistema em boas condições' : 'Sistema requer atenção'}</h3><p>${s.critical ? 'Há equipamentos em estado crítico que exigem atenção.' : 'A maioria das bombas está operando normalmente.'}</p>
       <div class="hero-indicators"><span class="small-indicator"><span class="indicator-dot"></span><b>${s.total}</b> Monitoradas</span><span class="small-indicator"><span class="indicator-dot good"></span><b>${s.operational}</b> Em operação</span><span class="small-indicator"><span class="indicator-dot warn"></span><b>${s.attention}</b> Em atenção</span><span class="small-indicator"><span class="indicator-dot critical"></span><b>${s.critical}</b> Críticas</span></div>
    </div>
  </section>`;
}
function statTiles() {
  const s = summary();
  const list = [
    { label: 'Bombas monitoradas', n: s.total, icon: 'pump', cls: '' },
    { label: 'Em operação', n: s.operational, icon: 'check', cls: 'good' },
    { label: 'Em atenção', n: s.attention, icon: 'alert', cls: 'warn' },
    { label: 'Estado crítico', n: s.critical, icon: 'alert', cls: 'critical' },
  ];
  return `<section class="stats-grid" aria-label="Indicadores dos equipamentos">${list.map((i) => `<div class="stat-tile surface"><span class="stat-icon ${i.cls}">${ico(i.icon)}</span><div><strong>${i.n}</strong><p>${i.label}</p></div></div>`).join('')}</section>`;
}
function barChart(data) {
  return `<div class="bar-chart" role="img" aria-label="Gráfico dos últimos sete dias: ${data.map((v) => v + '%').join(', ')}"><div class="bar-y"><span>100%</span><span>50%</span><span>0%</span></div><div class="bar-plot">${data.map((val, i) => `<div class="bar-col"><div class="bar-body" data-value="${val}%" style="--bar-height:${val}%" title="${dateShort(i - 6)}: ${val}%"></div><span class="bar-date">${dateShort(i - 6)}</span></div>`).join('')}</div></div>`;
}
function donutPanel() {
  const s = summary(),
    good = (s.operational / s.total) * 100,
    attention = (s.attention / s.total) * 100;
  const bg = `conic-gradient(#1bad68 0 ${good}%,#f3aa27 ${good}% ${good + attention}%,#c42a36 ${good + attention}% 100%)`;
  return `<section class="analytics-panel surface"><h3 class="panel-title">Status das Bombas</h3><p class="panel-subtitle">Distribuição por nível de saúde</p><div class="status-panel-inner"><div class="legend">
  <span class="legend-item"><i class="legend-color" style="background:#1bad68"></i>Em operação <b>${s.operational}</b></span>
  <span class="legend-item"><i class="legend-color" style="background:#f3aa27"></i>Atenção <b>${s.attention}</b></span>
  <span class="legend-item"><i class="legend-color" style="background:#c42a36"></i>Crítico <b>${s.critical}</b></span>
  </div><div class="status-donut" style="background:${bg}" role="img" aria-label="${s.operational} operando, ${s.attention} em atenção, ${s.critical} críticos"><div class="status-donut-inner"><b>${s.total}</b><small>Total</small></div></div></div></section>`;
}
function historyPanel() {
  return `<section class="analytics-panel surface"><h3 class="panel-title">Histórico de Saúde</h3><p class="panel-subtitle">Evolução da saúde geral do sistema (últimos 7 dias)</p>${barChart(state.history)}</section>`;
}
function comparePanel() {
  return `<section class="analytics-panel surface"><h3 class="panel-title">Comparativo de Bombas</h3><p class="panel-subtitle">Saúde atual de cada equipamento</p><div class="table-scroll"><table class="compare-table"><thead><tr><th>Bomba</th><th>Saúde</th><th>Status</th></tr></thead><tbody>${state.pumps.map((p) => `<tr><td>${safe(p.name)}</td><td><div class="table-pct">${p.health}% ${progress(p.health)}</div></td><td><span class="table-status" style="--dot:${statusFor(p.health).color}">${statusFor(p.health).label}</span></td></tr>`).join('')}</tbody></table></div></section>`;
}
function analytics() {
  return `<div class="analytics-grid">${donutPanel()}${historyPanel()}${comparePanel()}</div>`;
}
function pumpSection(title, description, showAll = false) {
  return `<section aria-label="Bombas monitoradas"><div class="content-head"><div><h2>${title}</h2><p>${description} <span id="filter-count"></span></p></div>${showAll ? `<button type="button" class="text-action" data-route="bombas">Ver todas as bombas </button>` : ''}</div><div id="pump-list" class="pump-grid">${pumpList()}</div></section>`;
}
function dashboard() {
  return `${demoStrip()}${hero()}${statTiles()}${pumpSection('Bombas Monitoradas', 'Selecione uma bomba para consultar os detalhes.', true)}${analytics()}`;
}
function pumpsPage() {
  return `${demoStrip()}<div class="simple-head"><div><span class="eyebrow">EQUIPAMENTOS</span><h1 class="page-heading">Bombas Monitoradas</h1><p class="lead">Consulte e compare os indicadores de todos os equipamentos.</p></div><div class="map-actions"><button class="secondary-btn" type="button" data-action="simulate">${ico('refresh')} Simular leitura</button><a class="primary-btn" href="#cadastro">Cadastrar bomba</a></div></div>
  <div class="filter-toolbar" role="group" aria-label="Filtrar bombas">${[
    { id: 'todos', label: 'Todas' },
    { id: 'operacao', label: 'Em operação' },
    { id: 'atencao', label: 'Atenção' },
    { id: 'critico', label: 'Críticas' },
  ]
    .map(
      (f) =>
        `<button type="button" data-action="filter" data-filter="${f.id}" class="filter-chip ${state.filter === f.id ? 'active' : ''}">${f.label}</button>`,
    )
    .join('')}
   <select class="sort-select" id="sort-select" aria-label="Ordenar bombas"><option value="original">Ordenar: padrão</option><option value="high">Maior saúde primeiro</option><option value="low">Menor saúde primeiro</option><option value="az">Nome (A–Z)</option></select>
  </div><div class="pump-grid" id="pump-list">${pumpList()}</div>`;
}
function lineChart(data) {
  const width = 680,
    height = 235,
    x0 = 39,
    plotW = 610,
    top = 22,
    plotH = 166;
  const coords = data.map((v, i) => [
    x0 + (plotW * i) / (data.length - 1),
    top + plotH - (plotH * v) / 100,
  ]);
  const points = coords.map((v) => v.join(',')).join(' ');
  const area = `M${coords[0][0]} ${top + plotH} L${coords.map((p) => p.join(' ')).join(' L')} L${coords.at(-1)[0]} ${top + plotH} Z`;
  return `<svg class="line-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Histórico de saúde: ${data.join(', ')} por cento"><defs><linearGradient id="lineFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#11a9ef" stop-opacity=".22"/><stop offset="1" stop-color="#11a9ef" stop-opacity="0"/></linearGradient></defs>
  ${[0, 50, 100]
    .map((v) => {
      const y = top + plotH - (v * plotH) / 100;
      return `<line class="grid" x1="39" y1="${y}" x2="649" y2="${y}"/><text class="axis-label" x="30" y="${y + 4}" text-anchor="end">${v}%</text>`;
    })
    .join('')}
  <path class="area" d="${area}"/><polyline class="line" points="${points}"/>${coords.map(([x, y], i) => `<circle class="point" cx="${x}" cy="${y}" r="4.5"><title>${dateShort(i - 6)}: ${data[i]}%</title></circle><text class="axis-label" x="${x}" y="221" text-anchor="middle">${dateShort(i - 6)}</text>`).join('')}</svg>`;
}
function comparePanelTableOnly() {
  return `<div class="table-scroll"><table class="report-table"><thead><tr><th>Equipamento</th><th>Saúde</th><th>Vazão</th><th>Pressão</th><th>Temperatura</th><th>Situação</th></tr></thead><tbody>${state.pumps.map((p) => `<tr><td>${safe(p.name)}</td><td><b>${p.health}%</b></td><td>${fmt(p.flow)} m³/h</td><td>${fmt(p.pressure, 1)} bar</td><td>${fmt(p.temp)} °C</td><td>${pill(p)}</td></tr>`).join('')}</tbody></table></div>`;
}
function graphsPage() {
  return `${demoStrip()}<div class="simple-head"><div><span class="eyebrow">ANÁLISES</span><h1 class="page-heading">Gráficos e indicadores</h1><p class="lead">Visualização histórica e distribuição de saúde dos equipamentos.</p></div><button class="secondary-btn" data-action="simulate" type="button">${ico('refresh')} Simular leitura</button></div>
   <section class="detail-chart-grid"><div class="detail-panel surface"><h2 class="panel-title">Histórico geral da saúde</h2><p class="panel-subtitle">Últimos 7 dias</p>${lineChart(state.history)}</div><div class="detail-panel surface"><h2 class="panel-title">Distribuição dos equipamentos</h2><p class="panel-subtitle">Status atual dos equipamentos</p><div style="margin-top:15px">${donutPanel()}</div></div></section>${analytics()}`;
}
function reportsPage() {
  return `<div class="simple-head"><div><span class="eyebrow">DOCUMENTOS</span><h1 class="page-heading">Relatórios por equipamento</h1><p class="lead">Escolha o equipamento e selecione o período na tela de relatório.</p></div></div>
  <div class="notice">${ico('info')} A base Linhares é um histórico ilustrativo compartilhado nesta demonstração.</div>
  <div class="report-equipment-grid">${state.pumps
    .map(
      (
        p,
      ) => `<a class="report-equipment surface" href="/equipamento.html?bomba=${encodeURIComponent(p.id)}&relatorio=1">
  ${pumpImg(p)}<div><h2>${safe(p.name)}</h2><p>Escolher período e gerar relatório</p><span>Indicadores · gráfico · CSV · PDF</span></div></a>`,
    )
    .join('')}</div>`;
}
function alertsPage() {
  const attention = state.pumps.filter((p) => p.health < 70);
  return `<div class="simple-head"><div><h1 class="page-heading">Alertas</h1></div><button class="secondary-btn" data-action="ack" type="button">${ico('check')} Marcar como visto</button></div>
    <p class="os-queue-link"><a class="secondary-btn" href="#ordens">Ver ordens de serviço</a></p>
    ${reviewAlerts(state.pumps, safe)}
    <h2 class="panel-title">Saúde dos equipamentos</h2>${demoStrip()}
 <div class="alerts-list">${attention.length ? attention.map((p) => `<article class="alert-item surface"><span class="alert-symbol">${ico('alert')}</span><div><h3>${safe(p.name)} — ${statusFor(p.health).label}</h3><p>Indicador de saúde em ${p.health}%. Verifique os dados do equipamento nesta simulação.</p><span class="status-pill ${statusFor(p.health).key}" style="margin-top:10px">${state.alertAcknowledged ? 'Visualizado' : 'Aguardando análise'}</span></div>${p.exampleLocation ? '' : `<a class="secondary-btn" href="${safe(newOrderLink(p, 'Verificar alerta de saúde'))}">Abrir ordem</a>`}<button class="secondary-btn" data-action="details" data-id="${p.id}" type="button">Ver bomba </button></article>`).join('') : `<div class="empty-state surface">${ico('check')}<h3>Nenhum alerta no momento</h3><p>Todos os equipamentos estão acima do limite demonstrativo de atenção.</p></div>`}</div>`;
}
function settingsPage() {
  return `${demoStrip()}<div class="simple-head"><div><span class="eyebrow">PREFERÊNCIAS</span><h1 class="page-heading">Configurações</h1><p class="lead">Preferências desta demonstração local.</p></div></div>
 ${backupPanel}
 <section class="setting-list"><div class="setting-row surface"><div><h3>Mostrar notificações</h3><p>Exibir aviso numérico no ícone do sino quando houver alerta não visualizado.</p></div><label class="toggle"><input type="checkbox" data-setting="notifications" ${state.settings.notifications ? 'checked' : ''} aria-label="Mostrar notificações"><span></span></label></div>
 <div class="setting-row surface"><div><h3>Restaurar dados demonstrativos</h3><p>Retorna os valores e indicadores originais desta apresentação.</p></div><button class="secondary-btn" data-action="reset" type="button">${ico('refresh')} Restaurar</button></div>
 <div class="setting-row surface"><div><h3>Integração com API</h3><p>O catálogo e a base histórica são entregues pelo servidor Java. Os equipamentos físicos ainda não estão conectados.</p></div><span class="demo-label">${ico('info')} API local</span></div></section>`;
}

function navRender() {
  const active =
    state.route === 'cadastro'
      ? 'mapa'
      : state.route.startsWith('detalhes/')
        ? 'bombas'
        : state.route;
  $('#desktop-nav').innerHTML = NAV.map(
    (item) =>
      `<button class="nav-link ${item.id === active ? 'is-active' : ''}" type="button" data-route="${item.id}" ${item.id === active ? 'aria-current="page"' : ''}>${ico(item.icon)}<span>${item.label}</span>${item.id === 'alertas' && unreadCount() > 0 ? `<span class="nav-badge">${unreadCount()}</span>` : ''}</button>`,
  ).join('');
  $('#mobile-nav').innerHTML = MOBILE_NAV.map((id) => {
    const item = NAV.find((n) => n.id === id);
    return `<button type="button" data-route="${id}" class="bottom-link ${id === active ? 'is-active' : ''}" ${id === active ? 'aria-current="page"' : ''}>${ico(item.icon)}<span>${item.label}</span></button>`;
  }).join('');
}
function unreadCount() {
  return state.settings.notifications && !state.alertAcknowledged
    ? state.pumps.filter((p) => p.health < 70).length + reviewsDue(state.pumps).length
    : 0;
}
function applyImageFallbacks() {
  app.querySelectorAll('img[data-fallback]').forEach((img) => {
    img.addEventListener(
      'error',
      () => {
        if (!img.src.endsWith(img.dataset.fallback)) img.src = img.dataset.fallback;
      },
      { once: true },
    );
  });
}
function render() {
  disposeMap?.();
  disposeMap = undefined;
  state.route = (location.hash.replace(/^#/, '') || 'inicio').split('?')[0];
  if (
    state.route !== 'cadastro' &&
    !NAV.some((n) => n.id === state.route) &&
    !state.route.startsWith('detalhes/')
  )
    state.route = 'inicio';
  const t = {
    inicio: 'Visão geral',
    bombas: 'Bombas',
    mapa: 'Mapa',
    manutencao: 'Manutenção',
    ordens: 'Ordens de serviço',
    cadastro: 'Cadastro de bomba',
    graficos: 'Gráficos',
    relatorios: 'Relatórios',
    alertas: 'Alertas',
    configuracoes: 'Configurações',
  };
  $('#header-title').textContent = t[state.route] || 'Detalhes da bomba';
  $('#notification-count').textContent = String(unreadCount());
  $('#notification-count').style.display = unreadCount() ? 'grid' : 'none';
  navRender();
  let html = '';
  const selectedId = new URLSearchParams(location.hash.split('?')[1]).get('bomba');
  const editingPump =
    state.route === 'cadastro' && selectedId
      ? state.pumps.find((pump) => pump.id === selectedId && !pump.exampleLocation)
      : null;
  if (state.route === 'cadastro' && selectedId && !editingPump) {
    app.innerHTML =
      '<section class="empty-state surface"><h1>Cadastro indisponível para edição</h1><a href="#mapa">Voltar ao mapa</a></section>';
    return;
  }
  if (editingPump) $('#header-title').textContent = 'Editar bomba';
  switch (state.route) {
    case 'ordens':
      html = ordersPage(
        state.pumps,
        new URLSearchParams(location.hash.split('?')[1]),
        safe,
      );
      break;
    case 'manutencao':
      html = maintenancePage(state.pumps, selectedId, safe);
      break;
    case 'mapa':
    case 'cadastro':
      html = mapPage(state.route === 'cadastro', editingPump);
      break;
    case 'inicio':
      html = dashboard();
      break;
    case 'bombas':
      html = pumpsPage();
      break;
    case 'graficos':
      html = graphsPage();
      break;
    case 'relatorios':
      html = reportsPage();
      break;
    case 'alertas':
      html = alertsPage();
      break;
    case 'configuracoes':
      html = settingsPage();
      break;
    default:
      go(state.route);
      return;
  }
  app.innerHTML = html;
  if (state.route === 'ordens') {
    bindOrders(
      app,
      new URLSearchParams(location.hash.split('?')[1]),
      (updated, orderId, action) => {
        for (const items of [INITIAL_PUMPS, state.pumps]) {
          const pump = items.find((item) => item.id === updated.id);
          if (pump) {
            pump.workOrders = updated.workOrders;
            pump.maintenance = updated.maintenance;
          }
        }
        state.alertAcknowledged = false;
        go(
          'ordens?bomba=' +
            encodeURIComponent(updated.id) +
            '&os=' +
            encodeURIComponent(orderId),
        );
        toast(
          action === 'finish'
            ? 'Ordem concluída e serviço registrado no histórico.'
            : action === 'start'
              ? 'Serviço iniciado.'
              : 'Ordem aberta.',
        );
      },
    );
  }
  if (state.route === 'configuracoes') {
    bindBackup(app, async (message) => {
      await initializeHome();
      const status = app.querySelector('[data-backup-status]');
      if (status) status.textContent = message;
      toast(message);
    });
  }
  if (state.route === 'manutencao') {
    bindMaintenance(app, (updated) => {
      for (const items of [INITIAL_PUMPS, state.pumps]) {
        const pump = items.find((p) => p.id === updated.id);
        if (pump) pump.maintenance = updated.maintenance;
      }
      state.alertAcknowledged = false;
      render();
      toast('Serviço registrado.');
    });
  }
  if (state.route === 'mapa' || state.route === 'cadastro') {
    disposeMap = mountMap(app, state.pumps, editingPump, catalogChanged);
  }
  $('#global-search').value = state.search;
  $('#mobile-search').value = state.search;
  if ($('#sort-select')) $('#sort-select').value = state.sort;
  applyImageFallbacks();
  updateCount();
}
function catalogChanged(id, equipment) {
  const existed = INITIAL_PUMPS.some((pump) => pump.id === id);
  function apply(items) {
    if (!equipment) return items.filter((pump) => pump.id !== id);
    const pump = { ...equipment, short: equipment.summary, fallback: equipment.image };
    if (!existed) return [...items, pump];
    return items.map((item) => (item.id === id ? pump : item));
  }
  INITIAL_PUMPS = apply(INITIAL_PUMPS);
  state.pumps = apply(state.pumps);
  state.overallHealth = Math.round(
    state.pumps.reduce((sum, p) => sum + p.health, 0) / state.pumps.length,
  );
  go(equipment ? 'mapa?bomba=' + encodeURIComponent(id) : 'mapa');
  toast(
    equipment
      ? existed
        ? 'Alterações salvas.'
        : 'Bomba cadastrada e marcada no mapa.'
      : 'Bomba removida do catálogo e do mapa.',
  );
}
function updateCount() {
  const count = $('#filter-count');
  if (count)
    count.textContent = state.search ? `· ${filteredPumps().length} resultado(s)` : '';
}
function updatePumpList() {
  const list = $('#pump-list');
  if (!list) return;
  list.innerHTML = pumpList();
  applyImageFallbacks();
  updateCount();
}
function go(route) {
  if (route.startsWith('detalhes/')) {
    location.assign(
      '/equipamento.html?bomba=' + encodeURIComponent(route.split('/')[1]),
    );
    return;
  }
  if (location.hash === '#' + route) {
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else {
    location.hash = route;
  }
}
let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}
function simulateReadings() {
  state.pumps = state.pumps.map((p) => {
    const change = Math.floor(Math.random() * 7) - 3;
    const health = Math.max(25, Math.min(99, p.health + change));
    return {
      ...p,
      health,
      flow: Math.max(0, p.flow + Math.floor(Math.random() * 7) - 3),
      pressure: Math.max(
        0,
        Math.round((p.pressure + (Math.random() - 0.5) * 0.2) * 10) / 10,
      ),
      temp: Math.max(0, p.temp + Math.floor(Math.random() * 3) - 1),
      trend: [...p.trend.slice(1), health],
    };
  });
  state.overallHealth = Math.round(
    state.pumps.reduce((sum, p) => sum + p.health, 0) / state.pumps.length - 1.5,
  );
  state.history = [...state.history.slice(1), state.overallHealth];
  state.lastUpdated = new Date();
  state.alertAcknowledged = false;
  render();
  toast('Dados de demonstração atualizados. Nenhuma bomba real foi consultada.');
}
function reset() {
  state.pumps = INITIAL_PUMPS.map((p) => ({ ...p, trend: [...p.trend] }));
  state.history = [81, 80, 83, 81, 82, 80, 78];
  state.overallHealth = 78;
  state.lastUpdated = new Date();
  state.alertAcknowledged = false;
  state.search = '';
  state.filter = 'todos';
  state.sort = 'original';
  render();
  toast('Indicadores demonstrativos restaurados.');
}
function exportCSV() {
  const rows = [
    [
      'Bomba',
      'Saúde (%)',
      'Status',
      'Vazão (m³/h)',
      'Pressão (bar)',
      'Temperatura (°C)',
      'Observação',
    ],
    ...state.pumps.map((p) => [
      /^[=+@-]/.test(p.name) ? "'" + p.name : p.name,
      p.health,
      statusFor(p.health).label,
      p.flow,
      fmt(p.pressure, 1),
      p.temp,
      'DADOS DEMONSTRATIVOS',
    ]),
  ];
  const csv =
    '\ufeff' +
    rows
      .map((row) => row.map((x) => `"${String(x).replaceAll('"', '""')}"`).join(';'))
      .join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'higra-relatorio-demonstrativo.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Relatório demonstrativo gerado em CSV.');
}
function events() {
  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action], [data-route]');
    if (!target) {
      const card = e.target.closest('[data-pump]');
      if (card && !e.target.closest('a')) go('detalhes/' + card.dataset.pump);
      return;
    }
    if (target.matches('a')) e.preventDefault();
    if (target.dataset.route) {
      go(target.dataset.route);
      return;
    }
    switch (target.dataset.action) {
      case 'details':
        go('detalhes/' + target.dataset.id);
        break;
      case 'filter':
        state.filter = target.dataset.filter;
        render();
        break;
      case 'clear-filters':
        state.filter = 'todos';
        state.search = '';
        render();
        break;
      case 'simulate':
        simulateReadings();
        break;
      case 'reset':
        reset();
        break;
      case 'export':
        exportCSV();
        break;
      case 'ack':
        state.alertAcknowledged = true;
        render();
        toast('Alertas marcados como visualizados.');
        break;
    }
  });
  document.addEventListener('input', (e) => {
    if (!['global-search', 'mobile-search'].includes(e.target.id)) return;
    state.search = e.target.value;
    const other =
      e.target.id === 'global-search' ? $('#mobile-search') : $('#global-search');
    if (other) other.value = state.search;
    if (!['inicio', 'bombas'].includes(state.route)) {
      go('bombas');
      return;
    }
    updatePumpList();
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'sort-select') {
      state.sort = e.target.value;
      updatePumpList();
    }
    if (e.target.dataset.setting === 'notifications') {
      state.settings.notifications = e.target.checked;
      render();
      toast('Preferência de notificações atualizada.');
    }
  });
  window.addEventListener('hashchange', () => {
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
}
$('#year').textContent = new Date().getFullYear();
events();
async function initializeHome() {
  app.innerHTML =
    '<div class="empty-state surface" role="status">Carregando os equipamentos…</div>';
  try {
    const response = await fetch('/api/equipment');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    INITIAL_PUMPS = (await response.json()).map((p) => ({
      ...p,
      short: p.summary,
      fallback: p.image,
    }));
    state.pumps = INITIAL_PUMPS.map((p) => ({ ...p, trend: [...p.trend] }));
    state.overallHealth = Math.round(
      state.pumps.reduce((sum, p) => sum + p.health, 0) / state.pumps.length,
    );
    render();
  } catch {
    app.innerHTML =
      '<div class="empty-state surface"><h1>Não foi possível carregar os equipamentos</h1><p>Confira se o servidor Java está em execução.</p><button type="button" class="secondary-btn" id="retry-home">Tentar novamente</button></div>';
    document.getElementById('retry-home').addEventListener('click', initializeHome);
  }
}
void initializeHome();
