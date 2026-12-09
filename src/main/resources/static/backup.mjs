export const backupPanel = `
  <section class="backup-panel surface" aria-labelledby="backup-title">
    <h2 id="backup-title">Backup dos cadastros</h2>
    <p>Guarde uma cópia das bombas cadastradas, das posições no mapa, das manutenções e das ordens de serviço.</p>
    <button type="button" class="primary-btn" data-backup-download>Baixar backup</button>
    <hr />
    <h3>Restaurar de um arquivo</h3>
    <p>Selecione um backup da Higra para conferir o conteúdo. Bombas que já existem neste computador serão mantidas com seu histórico atual.</p>
    <label>Arquivo de backup (.json)
      <input type="file" accept=".json,application/json" data-backup-file />
    </label>
    <p role="status" aria-live="polite" data-backup-status></p>
    <div class="map-actions" data-backup-actions hidden>
      <button type="button" class="primary-btn" data-backup-confirm>Confirmar restauração</button>
      <button type="button" class="secondary-btn" data-backup-cancel>Cancelar</button>
    </div>
  </section>`;

export function bindBackup(root, onRestored) {
  const fileInput = root.querySelector('[data-backup-file]');
  const download = root.querySelector('[data-backup-download]');
  const status = root.querySelector('[data-backup-status]');
  const actions = root.querySelector('[data-backup-actions]');
  const confirm = root.querySelector('[data-backup-confirm]');
  const cancel = root.querySelector('[data-backup-cancel]');
  let pending;
  const endpoint = '/api/equipment/backup';

  download.onclick = async () => {
    download.disabled = true;
    try {
      const response = await fetch(endpoint);
      if (!response.ok) throw new Error();
      const archive = await response.json();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(archive, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'higra-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent =
        'Backup gerado. Bombas no arquivo: ' + archive.pumps.length + '.';
    } catch {
      status.textContent =
        'Não foi possível baixar o backup. Confira a conexão com o painel.';
    } finally {
      download.disabled = false;
    }
  };

  cancel.onclick = () => {
    fileInput.value = '';
    pending = null;
    actions.hidden = true;
    status.textContent = 'Restauração cancelada.';
  };

  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    actions.hidden = true;
    pending = null;
    if (!file) {
      status.textContent = '';
      return;
    }
    fileInput.disabled = true;
    status.textContent = 'Conferindo o arquivo…';
    try {
      const backup = JSON.parse(await file.text());
      const preview = await postBackup('preview', backup);
      status.textContent = `Bombas a recuperar: ${preview.newIds.length}. Serviços a recuperar: ${preview.services}. Bombas já cadastradas: ${preview.skipped}.`;
      if (preview.newIds.length) {
        pending = { backup, newIds: preview.newIds };
        actions.hidden = false;
      } else {
        fileInput.value = '';
      }
    } catch (error) {
      status.textContent =
        error instanceof SyntaxError
          ? 'O arquivo não contém um backup JSON válido.'
          : error.message;
      fileInput.value = '';
    } finally {
      fileInput.disabled = false;
    }
  };

  confirm.onclick = async () => {
    if (!pending || confirm.disabled) return;
    confirm.disabled = cancel.disabled = fileInput.disabled = true;
    try {
      const result = await postBackup('restore', pending);
      pending = null;
      actions.hidden = true;
      await onRestored(
        'Restauração concluída. Bombas recuperadas: ' +
          result.newIds.length +
          '. Serviços: ' +
          result.services +
          '.',
      );
    } catch (error) {
      status.textContent = error.message;
      actions.hidden = true;
      fileInput.value = '';
      pending = null;
    } finally {
      confirm.disabled = cancel.disabled = fileInput.disabled = false;
    }
  };

  async function postBackup(action, body) {
    let response;
    try {
      response = await fetch(endpoint + '/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error(
        'Sem conexão com o servidor. Confira a conexão e selecione o arquivo novamente.',
      );
    }
    if (response.status === 409)
      throw new Error(
        'O catálogo mudou. Selecione o arquivo novamente para conferir a prévia.',
      );
    if (response.status === 400)
      throw new Error(
        'Arquivo incompatível ou com dados inválidos. Escolha um backup da Higra.',
      );
    if (!response.ok)
      throw new Error(
        'Não foi possível concluir a operação. Selecione o arquivo novamente.',
      );
    return response.json();
  }
}
