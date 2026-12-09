export function localDay(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function displayDate(day) {
  return day.split('-').reverse().join('/');
}

function history(pump) {
  // Para serviços do mesmo dia, o último lançamento define a próxima revisão.
  return [...(pump.maintenance ?? [])]
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function reviewsDue(pumps, today = localDay()) {
  const reminders = [];
  for (const pump of pumps) {
    const due = history(pump)[0]?.nextReview;
    if (!due) continue;
    const days = (Date.parse(due) - Date.parse(today)) / 86400000;
    if (days > 7) continue;
    const status =
      days < 0 ? 'Revisão atrasada' : days === 0 ? 'Revisão hoje' : 'Revisão próxima';
    reminders.push({ pump, due, status });
  }
  return reminders.sort((a, b) => a.due.localeCompare(b.due));
}

export function reviewAlerts(pumps, safe) {
  const reminders = reviewsDue(pumps);
  return `<section class="service-reminders"><h2>Revisões de manutenção</h2>
    ${
      reminders.length
        ? reminders
            .map(
              ({ pump, due, status }) =>
                `<article class="alert-item surface"><div><h3>${safe(pump.name)}</h3>
        <p><strong>${status}</strong> · ${displayDate(due)}</p></div>
        <div class="map-actions"><a class="primary-btn" href="#ordens?nova=1&amp;bomba=${encodeURIComponent(pump.id)}&amp;tarefa=${encodeURIComponent('Revisão prevista para ' + displayDate(due))}">Abrir ordem</a>
        <a class="secondary-btn" href="#manutencao?bomba=${encodeURIComponent(pump.id)}">Ver manutenção</a></div></article>`,
            )
            .join('')
        : '<p>Nenhuma revisão atrasada ou prevista para os próximos 7 dias.</p>'
    }
    </section>`;
}

export function maintenancePage(pumps, selectedId, safe) {
  const registered = pumps.filter((p) => !p.exampleLocation);
  const pump = selectedId ? registered.find((p) => p.id === selectedId) : registered[0];
  const heading =
    '<header class="simple-head"><h1 class="page-heading">Manutenção</h1><a class="secondary-btn" href="#ordens">Ordens de serviço</a></header>';
  if (!pump) {
    return (
      heading +
      (registered.length
        ? '<section class="surface empty-state"><h2>Cadastro indisponível</h2><a href="#manutencao">Ver outras bombas</a></section>'
        : '<section class="surface empty-state"><h2>Cadastre sua primeira bomba</h2><p>Os serviços e prazos ficam no histórico de cada bomba cadastrada.</p><a class="primary-btn" href="#cadastro">Cadastrar bomba</a></section>')
    );
  }
  const entries = history(pump);
  const next = entries[0]?.nextReview;
  return (
    heading +
    `<div class="service-layout">
    <section class="surface service-panel">
      <label for="service-pump">Equipamento</label>
      <select id="service-pump">${registered.map((p) => `<option value="${safe(p.id)}" ${p.id === pump.id ? 'selected' : ''}>${safe(p.name)}</option>`).join('')}</select>
      <h2>Registrar serviço</h2>
      <form id="service-form">
        <label>Data do serviço<input type="date" name="date" required value="${localDay()}" max="${localDay()}" /></label>
        <label>Serviço realizado<textarea name="description" rows="3" maxlength="600" required placeholder="Ex.: troca do selo mecânico"></textarea></label>
        <label>Próxima revisão (opcional)<input type="date" name="nextReview" /></label>
        <small>O serviço mais recente define a próxima revisão. Deixe em branco se não houver uma data prevista.</small>
        <p class="save-error" role="alert" hidden></p>
        <button class="primary-btn" type="submit">Salvar serviço</button>
      </form>
    </section>
    <section class="surface service-panel"><h2>Histórico de serviços</h2>
      <p class="review-date">Próxima revisão <strong>${next ? displayDate(next) : 'Sem agendamento'}</strong></p>
      ${entries.length ? `<ol class="service-list">${entries.map((entry) => `<li><time datetime="${safe(entry.date)}">${displayDate(entry.date)}</time><p>${safe(entry.description)}</p>${entry.nextReview ? `<small>Revisão prevista em ${displayDate(entry.nextReview)}</small>` : ''}</li>`).join('')}</ol>` : '<p>Nenhum serviço registrado para esta bomba.</p>'}
    </section></div>`
  );
}

export function bindMaintenance(root, onSaved) {
  const form = root.querySelector('#service-form');
  if (!form) return;
  const select = root.querySelector('#service-pump');
  const id = select.value;
  select.onchange = () => {
    location.hash = 'manutencao?bomba=' + encodeURIComponent(select.value);
  };
  const fields = form.elements;
  fields.nextReview.min = fields.date.value;
  fields.date.oninput = () => {
    fields.nextReview.min = fields.date.value;
  };
  const entryId = crypto.randomUUID();
  form.onsubmit = async (event) => {
    event.preventDefault();
    const error = form.querySelector('[role="alert"]');
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    error.hidden = true;
    try {
      const response = await fetch(
        '/api/equipment/' + encodeURIComponent(id) + '/maintenance/' + entryId,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: fields.date.value,
            description: fields.description.value.trim(),
            nextReview: fields.nextReview.value || null,
          }),
        },
      );
      if (!response.ok) {
        if (response.status === 400)
          throw new Error('Confira as datas e descreva o serviço realizado.');
        if (response.status === 404)
          throw new Error('Esta bomba foi excluída. Atualize a página.');
        if (response.status === 409)
          throw new Error(
            'O serviço já foi salvo. Atualize a página para consultar o histórico.',
          );
        throw new Error('Não foi possível salvar o serviço. Tente novamente.');
      }
      onSaved(await response.json());
    } catch (problem) {
      error.textContent =
        problem instanceof TypeError
          ? 'Sem conexão com o servidor. Tente novamente.'
          : problem.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
}
