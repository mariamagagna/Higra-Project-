const formHtml = `
  <form id="pump-registration" class="map-side surface">
    <h2>Dados da bomba</h2>
    <label>Nome da bomba
      <input name="name" required maxlength="80" placeholder="Ex.: Captação norte" />
    </label>
    <label>Modelo
      <select name="model" required><option value="">Selecione o modelo</option></select>
    </label>
    <fieldset>
      <legend>Localização</legend>
      <p>Clique no mapa ou digite as coordenadas em graus decimais.</p>
      <label>Latitude
        <input type="number" name="latitude" min="-85.051128" max="85.051128" step="any" required />
      </label>
      <label>Longitude
        <input type="number" name="longitude" min="-180" max="180" step="any" required />
      </label>
    </fieldset>
    <p class="save-error" role="alert" hidden></p>
    <button class="primary-btn" type="submit">Salvar bomba</button>
  </form>`;

export function mapPage(editing, pump) {
  const title = pump ? 'Editar bomba' : editing ? 'Cadastrar bomba' : 'Mapa de bombas';
  const subtitle = editing
    ? pump
      ? 'Para mover a bomba, clique no novo local ou altere as coordenadas.'
      : 'Identifique o equipamento e marque o ponto de instalação.'
    : 'Selecione um ponto para consultar o equipamento.';
  const action = editing
    ? '<a class="secondary-btn" href="#mapa">Voltar ao mapa</a>'
    : '<a class="primary-btn" href="#cadastro">Cadastrar bomba</a>';
  return `<header class="simple-head">
    <div><h1 class="page-heading">${title}</h1><p class="lead">${subtitle}</p></div>
    ${action}
  </header>
  <div class="map-layout">
    <section class="map-card surface" aria-label="Localização das bombas">
      <div class="map-tools"><strong>Localização</strong><button type="button" class="text-action" id="map-fit">Ver todos os pontos</button></div>
      <div id="pump-map" aria-label="Mapa interativo das bombas"></div>
      <p class="tile-message" role="status" hidden>Mapa de ruas indisponível. Os pontos e o cadastro por coordenadas continuam disponíveis.</p>
      <footer class="map-key"><span><i></i>Cadastrada</span><span><i></i>Local de exemplo</span></footer>
    </section>
    ${editing ? formHtml : '<section class="map-side surface"><h2>Equipamentos no mapa</h2><div class="map-list"></div></section>'}
  </div>
  <dialog class="delete-dialog" aria-labelledby="delete-title" aria-describedby="delete-description">
    <h2 id="delete-title">Excluir bomba?</h2>
    <p id="delete-description"></p>
    <p class="save-error" role="alert" hidden></p>
    <div class="map-actions">
      <button class="secondary-btn" type="button" data-cancel autofocus>Cancelar</button>
      <button class="delete-confirm" type="button" data-confirm>Excluir bomba</button>
    </div>
  </dialog>`;
}

function pin(example, draft = false) {
  return L.divIcon({
    className: 'map-icon',
    html:
      '<span class="map-pin ' +
      (draft ? 'draft' : example ? 'example' : '') +
      '"></span>',
    iconSize: [28, 36],
    iconAnchor: [14, 34],
    popupAnchor: [0, -32],
  });
}

function popup(pump, askDelete) {
  const box = document.createElement('div');
  box.className = 'pump-popup';
  const title = document.createElement('strong');
  title.textContent = pump.name;
  const coordinates = document.createElement('span');
  coordinates.textContent = [pump.latitude, pump.longitude]
    .map((n) => n.toFixed(5))
    .join(', ');
  const link = document.createElement('a');
  link.href = '/equipamento.html?bomba=' + encodeURIComponent(pump.id);
  link.textContent = 'Abrir detalhes';
  box.append(title, coordinates, link);
  if (!pump.exampleLocation) {
    const actions = document.createElement('div');
    actions.className = 'map-actions';
    const edit = document.createElement('a');
    edit.href = '#cadastro?bomba=' + encodeURIComponent(pump.id);
    edit.textContent = 'Editar';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'delete-link';
    remove.textContent = 'Excluir';
    remove.onclick = () => askDelete(pump);
    actions.append(edit, remove);
    box.append(actions);
  }
  return box;
}

function bindDeletion(dialog, onChanged) {
  const cancel = dialog.querySelector('[data-cancel]');
  const confirm = dialog.querySelector('[data-confirm]');
  const error = dialog.querySelector('.save-error');
  let target;
  cancel.onclick = () => dialog.close();
  dialog.oncancel = (event) => {
    if (confirm.disabled) event.preventDefault();
  };
  confirm.onclick = async () => {
    if (confirm.disabled) return;
    confirm.disabled = cancel.disabled = true;
    error.hidden = true;
    try {
      const response = await fetch('/api/equipment/' + encodeURIComponent(target.id), {
        method: 'DELETE',
      });
      if (!response.ok && response.status !== 404) throw new Error();
      dialog.close();
      onChanged(target.id, null);
    } catch {
      error.textContent =
        'Não foi possível excluir a bomba. Confira a conexão e tente novamente.';
      error.hidden = false;
    } finally {
      confirm.disabled = cancel.disabled = false;
    }
  };
  return (pump) => {
    target = pump;
    error.hidden = true;
    dialog.querySelector('#delete-description').textContent =
      '“' + pump.name + '” será removida do mapa e do catálogo.';
    dialog.showModal();
    cancel.focus();
  };
}

export function mountMap(root, pumps, editingPump, onChanged) {
  const form = root.querySelector('form');
  const askDelete = bindDeletion(root.querySelector('.delete-dialog'), onChanged);
  const canvas = root.querySelector('#pump-map');
  const map = L.map(canvas, {
    scrollWheelZoom: false,
    zoomControl: false,
    minZoom: 2,
    maxZoom: 19,
  });
  L.control.zoom({ zoomInTitle: 'Aproximar', zoomOutTitle: 'Afastar' }).addTo(map);
  map.attributionControl.setPrefix(false);
  const bounds = L.latLngBounds(pumps.map((p) => [p.latitude, p.longitude]));
  const fit = () => map.fitBounds(bounds, { padding: [38, 42], maxZoom: 15 });
  fit();
  root.querySelector('#map-fit').onclick = fit;
  const notice = root.querySelector('.tile-message');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  })
    .on('tileerror', () => {
      notice.hidden = false;
    })
    .on('loading', () => {
      notice.hidden = true;
    })
    .addTo(map);
  const selected = new URLSearchParams(location.hash.split('?')[1]).get('bomba');
  for (const pump of pumps) {
    if (pump.id === editingPump?.id) continue;
    const point = [pump.latitude, pump.longitude];
    const marker = L.marker(point, {
      icon: pin(pump.exampleLocation),
      title: pump.name,
      alt: pump.name,
      interactive: !form,
      keyboard: !form,
    }).addTo(map);
    if (form) {
      if (pump.exampleLocation)
        form.elements.model.add(new Option(pump.name, pump.model));
      continue;
    }
    marker.bindPopup(popup(pump, askDelete));
    const focus = () => {
      map.setView(point, Math.max(14, map.getZoom()), { animate: false });
      marker.openPopup();
    };
    if (selected === pump.id) focus();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-item';
    const img = document.createElement('img');
    img.src = pump.image;
    img.alt = '';
    const label = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = pump.name;
    const source = document.createElement('small');
    source.textContent = pump.exampleLocation
      ? 'Local de exemplo · Linhares'
      : pump.summary;
    label.append(name, source);
    button.append(img, label);
    button.onclick = () => {
      focus();
      canvas.scrollIntoView({ block: 'nearest' });
    };
    root.querySelector('.map-list').append(button);
  }
  if (form) {
    bindRegistration(form, map, editingPump, onChanged);
    if (editingPump) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'delete-link';
      remove.textContent = 'Excluir bomba';
      remove.onclick = () => askDelete(editingPump);
      form.append(remove);
    }
  }
  return () => map.remove();
}

function bindRegistration(form, map, pump, onChanged) {
  const { latitude, longitude } = form.elements;
  let draft;
  const showPoint = (center) => {
    if (!latitude.validity.valid || !longitude.validity.valid) {
      draft?.remove();
      draft = undefined;
      return;
    }
    const point = [latitude.valueAsNumber, longitude.valueAsNumber];
    if (draft) draft.setLatLng(point);
    else
      draft = L.marker(point, {
        icon: pin(false, true),
        title: 'Local escolhido',
        interactive: false,
      }).addTo(map);
    if (center) map.setView(point, Math.max(13, map.getZoom()), { animate: false });
  };
  if (pump) {
    form.elements.name.value = pump.name;
    form.elements.model.value = pump.model;
    latitude.value = pump.latitude;
    longitude.value = pump.longitude;
    form.querySelector('[type="submit"]').textContent = 'Salvar alterações';
    showPoint(true);
  }
  map.on('click', (event) => {
    const point = event.latlng.wrap();
    latitude.value = Math.max(-85.051128, Math.min(85.051128, point.lat)).toFixed(6);
    longitude.value = point.lng.toFixed(6);
    showPoint(false);
  });
  latitude.onchange = longitude.onchange = () => showPoint(true);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    const error = form.querySelector('.save-error');
    if (button.disabled) return;
    button.disabled = true;
    error.hidden = true;
    try {
      const url = pump
        ? '/api/equipment/' + encodeURIComponent(pump.id)
        : '/api/equipment';
      const response = await fetch(url, {
        method: pump ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.elements.name.value.trim(),
          model: form.elements.model.value,
          latitude: latitude.valueAsNumber,
          longitude: longitude.valueAsNumber,
        }),
      });
      if (!response.ok)
        throw new Error(
          response.status === 400
            ? 'Confira o nome, o modelo e as coordenadas.'
            : response.status === 404
              ? 'Este cadastro foi excluído. Volte ao mapa e atualize a página.'
              : 'Não foi possível salvar. Confira se o servidor está rodando.',
        );
      const saved = await response.json();
      onChanged(saved.id, saved);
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
