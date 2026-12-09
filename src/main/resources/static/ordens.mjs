import { localDay, displayDate } from './manutencao.mjs';

function orderLink(pump, order) {
  return '#ordens?' + new URLSearchParams({ bomba: pump.id, os: order.id });
}

export function newOrderLink(pump, task = '') {
  return '#ordens?' + new URLSearchParams({ nova: '1', bomba: pump.id, tarefa: task });
}

export function sortedOrders(pumps) {
  const rows = [];
  for (const pump of pumps) {
    const services = new Map(pump.maintenance.map((service) => [service.id, service]));
    for (const order of pump.workOrders ?? []) {
      const service = services.get(order.id);
      const status = service
        ? 'Concluída'
        : order.startedOn
          ? 'Em andamento'
          : 'Aberta';
      rows.push({ pump, order, service, status });
    }
  }
  return rows.sort((a, b) => {
    if (a.service && b.service) return b.service.date.localeCompare(a.service.date);
    if (a.service || b.service) return a.service ? 1 : -1;
    return (
      a.order.request.due.localeCompare(b.order.request.due) ||
      a.pump.name.localeCompare(b.pump.name, 'pt-BR')
    );
  });
}

function orderList(rows, safe) {
  return rows
    .map(({ pump, order, status, service }) => {
      const late = !service && order.request.due < localDay();
      return `<a class="os-row" href="${orderLink(pump, order)}">
      <span><strong>${safe(order.request.task)}</strong><small>${safe(pump.name)} · ${safe(order.request.assignee)}</small></span>
      <span><b>${status}</b><small class="${late ? 'os-late' : ''}">${late ? 'Prazo vencido' : 'Prazo'} · ${displayDate(order.request.due)}</small></span>
    </a>`;
    })
    .join('');
}

const back = '<a class="secondary-btn" href="#ordens">Voltar às ordens</a>';

function detail({ pump, order, service, status }, safe) {
  const request = order.request;
  let action = '';
  if (!order.startedOn) {
    action =
      '<form data-os-action="start"><button class="primary-btn">Iniciar serviço</button></form>';
  } else if (!service) {
    action = `<form data-os-action="finish"><h2>Concluir serviço</h2>
      <label>Serviço realizado<textarea name="description" rows="3" maxlength="600" required></textarea></label>
      <label>Próxima revisão (opcional)<input name="nextReview" type="date" min="${localDay()}" /></label>
      <button class="primary-btn">Concluir e salvar no histórico</button></form>`;
  }
  return `<div class="os-detail">
    <div class="simple-head os-controls">${back}<button type="button" class="secondary-btn" id="os-print">Imprimir / salvar PDF</button></div>
    <article class="service-panel surface os-sheet"><h1>Ordem de serviço</h1>
      <p class="os-ref">Higra · OS ${safe(order.id.slice(0, 8).toUpperCase())}</p>
      <h2>${safe(pump.name)}</h2>
      <dl><div><dt>Responsável</dt><dd>${safe(request.assignee)}</dd></div>
        <div><dt>Situação</dt><dd>${status}</dd></div>
        <div><dt>Abertura</dt><dd>${displayDate(order.openedOn)}</dd></div>
        <div><dt>Prazo</dt><dd>${displayDate(request.due)}</dd></div>
        ${order.startedOn ? `<div><dt>Início do serviço</dt><dd>${displayDate(order.startedOn)}</dd></div>` : ''}
      </dl>
      <h3>Serviço solicitado</h3><p class="os-notes">${safe(request.task)}</p>
      ${
        service
          ? `<h3>Conclusão · ${displayDate(service.date)}</h3><p class="os-notes">${safe(service.description)}</p>
      <p>Próxima revisão: ${service.nextReview ? displayDate(service.nextReview) : 'Sem agendamento'}</p>`
          : '<div class="os-field-notes"><h3>Anotações de campo</h3><hr /><hr /><hr /></div>'
      }
    </article>
    <section class="os-controls service-panel surface">${action}
      <a href="#manutencao?bomba=${encodeURIComponent(pump.id)}">Ver histórico da bomba</a>
      <p role="alert" class="save-error" hidden></p></section></div>`;
}

export function ordersPage(pumps, params, safe) {
  const registered = pumps.filter((p) => !p.exampleLocation);
  const rows = sortedOrders(registered);
  if (params.has('os')) {
    const row = rows.find(
      (r) => r.pump.id === params.get('bomba') && r.order.id === params.get('os'),
    );
    return row
      ? detail(row, safe)
      : `<section class="surface service-panel"><h1>Ordem não encontrada</h1>${back}</section>`;
  }
  if (!registered.length)
    return '<section class="surface service-panel"><h1>Ordens de serviço</h1><p>Cadastre uma bomba para abrir a primeira ordem.</p><a class="primary-btn" href="#cadastro">Cadastrar bomba</a></section>';
  if (params.has('nova')) {
    return `<header class="simple-head"><h1 class="page-heading">Abrir ordem de serviço</h1>${back}</header>
      <section class="surface service-panel os-form"><form data-os-action="open">
      <label>Bomba<select name="pump" required>${registered.map((p) => `<option value="${safe(p.id)}" ${p.id === params.get('bomba') ? 'selected' : ''}>${safe(p.name)}</option>`).join('')}</select></label>
      <label>Serviço solicitado<textarea name="task" rows="3" required maxlength="600">${safe((params.get('tarefa') ?? '').slice(0, 600))}</textarea></label>
      <label>Responsável<input name="assignee" maxlength="100" required /></label>
      <label>Prazo<input type="date" name="due" required /></label>
      <button class="primary-btn">Criar ordem</button></form><p role="alert" class="save-error" hidden></p></section>`;
  }
  const pending = rows.filter((row) => !row.service);
  const done = rows.filter((row) => row.service);
  return `<header class="simple-head"><h1 class="page-heading">Ordens de serviço</h1><a class="primary-btn" href="#ordens?nova=1">Abrir ordem</a></header>
    <section class="surface service-panel"><h2>Serviços pendentes (${pending.length})</h2>
    ${orderList(pending, safe) || '<p>Nenhuma ordem pendente.</p>'}</section>
    <section class="surface service-panel os-closed"><h2>Concluídas (${done.length})</h2>
    ${orderList(done, safe) || '<p>Nenhuma ordem concluída.</p>'}</section>`;
}

export function bindOrders(root, params, onSaved) {
  const print = root.querySelector('#os-print');
  if (print) print.onclick = () => window.print();
  const form = root.querySelector('[data-os-action]');
  if (!form) return;
  const action = form.dataset.osAction;
  const orderId = action === 'open' ? crypto.randomUUID() : params.get('os');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button');
    if (submit.disabled) return;
    submit.disabled = true;
    const error = root.querySelector('.save-error');
    error.hidden = true;
    const fields = form.elements;
    const id = action === 'open' ? fields.pump.value : params.get('bomba');
    let url =
      '/api/equipment/' +
      encodeURIComponent(id) +
      '/orders/' +
      encodeURIComponent(orderId);
    if (action !== 'open') url += '/' + action;
    const body =
      action === 'open'
        ? {
            task: fields.task.value.trim(),
            assignee: fields.assignee.value.trim(),
            due: fields.due.value,
          }
        : action === 'finish'
          ? {
              date: localDay(),
              description: fields.description.value.trim(),
              nextReview: fields.nextReview.value || null,
            }
          : undefined;
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        if (response.status === 400)
          throw new Error('Confira os campos e as datas do serviço.');
        if ([404, 409].includes(response.status))
          throw new Error('O cadastro mudou. Atualize a página e confira a ordem.');
        throw new Error('Não foi possível salvar. Tente novamente.');
      }
      onSaved(await response.json(), orderId, action);
    } catch (problem) {
      error.textContent =
        problem instanceof TypeError
          ? 'Sem conexão com o servidor. Tente novamente.'
          : problem.message;
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  };
}
