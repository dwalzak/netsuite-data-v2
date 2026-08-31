const $ = (id) => document.getElementById(id);
const dialog = $('form-dialog');

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function lastRunCell(s) {
  if (!s.lastRun) return '<span class="muted">never</span>';
  const { status, at, message, rowCount } = s.lastRun;
  const when = new Date(at).toLocaleString();
  const lines = [
    `<span class="status-${status}">${esc(status)}</span>`,
    `<span class="muted">${esc(when)}</span>`,
  ];
  if (status === 'success' && rowCount != null) lines.push(`<span class="muted">${rowCount} rows</span>`);
  if (status === 'running') {
    const mins = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
    lines.push(`<span class="muted">${mins} min elapsed</span>`);
  }
  if (message) lines.push(`<span class="muted">${esc(message)}</span>`);
  return lines.join('<br>');
}

async function loadSources() {
  const sources = await api('GET', '/api/sources');
  const rows = $('rows');
  rows.innerHTML = '';
  $('empty').hidden = sources.length > 0;
  for (const s of sources) {
    const keys = (s.primaryKeys || []).join(', ');
    const typeLabels = { suiteql: 'SuiteQL', savedSearch: 'Saved Search', dataset: 'Dataset', report: 'Report', workbook: 'Workbook' };
    const detail = s.type === 'suiteql'
      ? (s.query || '').replace(/\s+/g, ' ').trim().slice(0, 70)
      : (s.netsuiteId || '');
    const sourceText = `${typeLabels[s.type] || s.type}: ${detail}`;
    const tables = [s.targetTable, ...(s.extraQueries || []).map((q) => q.targetTable)]
      .filter(Boolean)
      .map((t) => `<code>${esc(t)}</code>`)
      .join('<br>');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="pill ${s.enabled ? 'on' : 'off'}">${s.enabled ? 'on' : 'off'}</span></td>
      <td>${esc(s.name)}${s.period ? ` <span class="muted">${esc(s.period)}</span>` : ''}</td>
      <td>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(sourceText)}">${esc(sourceText)}${s.type === 'suiteql' && (s.query || '').length > 70 ? '…' : ''}</a>` : esc(sourceText)}</td>
      <td>${tables}</td>
      <td>${esc(keys) || '<span class="muted">—</span>'}</td>
      <td>${esc(s.schedule || '') || '<span class="muted">—</span>'}</td>
      <td>${lastRunCell(s)}</td>
      <td class="actions">
        <button data-act="run" data-id="${s.id}">Run</button>
        <button data-act="edit" data-id="${s.id}">Edit</button>
        <button class="danger" data-act="del" data-id="${s.id}">Delete</button>
      </td>`;
    rows.appendChild(tr);
  }
}

async function loadHealth() {
  try {
    const h = await api('GET', '/api/health');
    $('dot-session').className = 'dot ' + (h.sessionSaved ? 'ok' : 'bad');
    $('dot-sql').className = 'dot ' + (h.sql ? 'ok' : 'bad');
    $('dot-sql').title = h.sqlError || '';
    $('dot-session').title = h.sessionSaved ? 'Logged-in session saved' : 'No saved session — run `npm run login`';
  } catch { /* ignore */ }
}

async function pollStatus() {
  try {
    const { running, loggingIn } = await api('GET', '/api/status');
    const busy = running || loggingIn;
    const banner = $('run-banner');
    banner.hidden = !busy;
    $('run-banner-text').textContent = loggingIn
      ? '● Logging in — finish in the browser window...'
      : '● A run is in progress...';
    $('btn-cancel-run').hidden = loggingIn;
    document
      .querySelectorAll('button[data-act="run"], #btn-run-all, #btn-login')
      .forEach((b) => (b.disabled = busy));
  } catch {
    /* ignore */
  }
}

function extraQueryBlock(eq) {
  const div = document.createElement('div');
  div.className = 'extra-query';
  div.style.cssText = 'border: 1px solid #d5d5d5; border-radius: 6px; padding: 0.6rem; margin: 0.5rem 0;';
  div.innerHTML = `
    <label>SuiteQL query</label>
    <textarea class="eq-query" rows="6" spellcheck="false" style="font-family: monospace; font-size: 0.85rem; width: 100%;"></textarea>
    <div class="row">
      <div><label>Target SQL table</label><input type="text" class="eq-table" placeholder="dbo.IVSProjectMargins" /></div>
      <div><label>Primary key column(s)</label><input type="text" class="eq-keys" placeholder="id, period_name" /></div>
    </div>
    <button type="button" class="eq-remove" style="margin-top: 0.4rem;">Remove query</button>`;
  div.querySelector('.eq-query').value = eq?.query || '';
  div.querySelector('.eq-table').value = eq?.targetTable || '';
  div.querySelector('.eq-keys').value = (eq?.primaryKeys || []).join(', ');
  div.querySelector('.eq-remove').onclick = () => div.remove();
  return div;
}

function readExtraQueries() {
  return [...document.querySelectorAll('#f-extras .extra-query')]
    .map((div) => ({
      query: div.querySelector('.eq-query').value.trim(),
      targetTable: div.querySelector('.eq-table').value.trim(),
      primaryKeys: div.querySelector('.eq-keys').value.split(',').map((k) => k.trim()).filter(Boolean),
    }))
    .filter((q) => q.query !== '' || q.targetTable !== '');
}

function openForm(source) {
  $('form-error').textContent = '';
  $('f-key-check-result').textContent = '';
  $('form-title').textContent = source ? 'Edit source' : 'Add source';
  $('f-id').value = source?.id || '';
  $('f-name').value = source?.name || '';
  $('f-type').value = source?.type || 'suiteql';
  $('f-query').value = source?.query || '';
  $('f-netsuiteId').value = source?.netsuiteId || '';
  $('f-scriptId').value = source?.scriptId || '';
  $('f-deployId').value = source?.deployId || '';
  $('f-period').value = source?.period || '';
  const extras = $('f-extras');
  extras.innerHTML = '';
  for (const eq of source?.extraQueries || []) extras.appendChild(extraQueryBlock(eq));
  syncSourceFields();
  $('f-url-wrap').hidden = !source?.url;
  $('f-url').href = source?.url || '#';
  $('f-url').textContent = source?.url || '';
  $('f-roleId').value = source?.roleId || '';
  $('f-targetTable').value = source?.targetTable || '';
  $('f-primaryKeys').value = (source?.primaryKeys || []).join(', ');
  $('f-incColumn').value = source?.incremental?.column || '';
  $('f-incLookback').value = source?.incremental?.lookbackDays ?? '';
  
  $('f-schedule-time').value = '';
  if (source?.schedule) {
    const cronParts = source.schedule.trim().split(/\s+/);
    if (cronParts.length >= 2) {
      const minutes = cronParts[0];
      const hours = cronParts[1];
      if (/^\d+$/.test(minutes) && /^\d+$/.test(hours)) {
        $('f-schedule-time').value = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
      }
    }
  }
  
  $('f-notes').value = source?.notes || '';
  $('f-stripSubtotal').checked = source ? !!source.stripSubtotal : false;
  $('f-skipNullKeys').checked = source ? !!source.skipNullKeys : false;
  $('f-enabled').checked = source ? !!source.enabled : true;
  syncSkipNullKeys();
  dialog.showModal();
}

function syncSourceFields() {
  const suiteql = $('f-type').value === 'suiteql';
  $('f-query-wrap').hidden = !suiteql;
  $('f-period-wrap').hidden = !suiteql;
  $('f-extra-wrap').hidden = !suiteql;
  $('f-netsuiteId-wrap').hidden = suiteql;
  $('f-query').required = suiteql;
  $('f-netsuiteId').required = !suiteql;
}

/** The skip-null-keys checkbox only makes sense with a primary key set. */
function syncSkipNullKeys() {
  const hasKeys = $('f-primaryKeys').value.trim() !== '';
  const box = $('f-skipNullKeys');
  box.disabled = !hasKeys;
  if (!hasKeys) box.checked = false;
}

function readForm() {
  const keys = $('f-primaryKeys').value.split(',').map((k) => k.trim()).filter(Boolean);
  const incCol = $('f-incColumn').value.trim();
  const lookbackRaw = $('f-incLookback').value.trim();
  const incremental = incCol
    ? { column: incCol, ...(lookbackRaw ? { lookbackDays: Number(lookbackRaw) } : {}) }
    : null;
  
  let schedule = null;
  const timeInput = $('f-schedule-time').value.trim();
  if (timeInput) {
    const [hours, minutes] = timeInput.split(':');
    schedule = `${minutes} ${hours} * * *`;
  }
  
  const type = $('f-type').value;
  return {
    name: $('f-name').value.trim(),
    type,
    query: type === 'suiteql' ? $('f-query').value.trim() : '',
    netsuiteId: type === 'suiteql' ? '' : $('f-netsuiteId').value.trim(),
    scriptId: type === 'suiteql' ? ($('f-scriptId').value.trim() || null) : null,
    deployId: type === 'suiteql' ? ($('f-deployId').value.trim() || null) : null,
    roleId: $('f-roleId').value.trim() || null,
    period: type === 'suiteql' ? ($('f-period').value.trim() || null) : null,
    extraQueries: type === 'suiteql' ? readExtraQueries() : [],
    targetTable: $('f-targetTable').value.trim(),
    primaryKeys: keys,
    enabled: $('f-enabled').checked,
    schedule,
    incremental,
    notes: $('f-notes').value.trim() || undefined,
    stripSubtotal: $('f-stripSubtotal').checked,
    skipNullKeys: keys.length > 0 && $('f-skipNullKeys').checked,
  };
}

async function saveForm() {
  const id = $('f-id').value;
  const payload = readForm();
  try {
    if (id) await api('PUT', `/api/sources/${id}`, payload);
    else await api('POST', '/api/sources', payload);
    dialog.close();
    await loadSources();
  } catch (e) {
    $('form-error').textContent = e.message;
  }
}

async function onRowClick(e) {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.dataset.id;
  const act = btn.dataset.act;
  if (act === 'run') {
    try {
      await api('POST', `/api/sources/${id}/run`);
      await pollStatus();
    } catch (err) {
      alert(err.message);
    }
  } else if (act === 'edit') {
    const sources = await api('GET', '/api/sources');
    openForm(sources.find((s) => s.id === id));
  } else if (act === 'del') {
    if (confirm('Delete this source? (The SQL table is left untouched.)')) {
      await api('DELETE', `/api/sources/${id}`);
      await loadSources();
    }
  }
}

$('btn-add').onclick = () => openForm(null);
$('btn-backup').onclick = async () => {
  try {
    const result = await api('POST', '/api/backup');
    alert(`✓ Backup created: ${result.backupFile}\n\nYour sources, settings, and credentials have been safely backed up.`);
  } catch (e) {
    alert(`✗ Backup failed: ${e.message}`);
  }
};
$('btn-restore').onclick = async () => {
  try {
    const { backups } = await api('GET', '/api/backups');
    const listDiv = $('restore-list');
    const noBackupsDiv = $('restore-no-backups');
    $('restore-error').textContent = '';
    listDiv.innerHTML = '';
    if (backups.length === 0) {
      noBackupsDiv.hidden = false;
    } else {
      noBackupsDiv.hidden = true;
      for (const b of backups) {
        const div = document.createElement('div');
        div.style.cssText = 'padding: 0.8rem; border: 1px solid #ddd; margin: 0.5rem 0; border-radius: 4px; cursor: pointer;';
        div.innerHTML = `<strong>${new Date(b.timestamp).toLocaleString()}</strong><br><small>${b.sourceCount} sources</small>`;
        div.onclick = async () => {
          if (!confirm(`Restore this backup from ${new Date(b.timestamp).toLocaleString()}?\n\nThis will overwrite your current sources and settings.`)) {
            return;
          }
          try {
            await api('POST', `/api/restore/${encodeURIComponent(b.file)}`);
            $('restore-dialog').close();
            await loadSources();
            alert('✓ Backup restored successfully!');
          } catch (e) {
            $('restore-error').textContent = e.message;
          }
        };
        listDiv.appendChild(div);
      }
    }
    $('restore-dialog').showModal();
  } catch (e) {
    alert(`✗ Failed to load backups: ${e.message}`);
  }
};
$('btn-login').onclick = async () => {
  try {
    await api('POST', '/api/login');
    await pollStatus();
  } catch (e) {
    alert(e.message);
  }
};
$('btn-refresh').onclick = () => { loadSources(); loadHealth(); };
$('btn-cancel-run').onclick = async () => {
  $('run-banner').hidden = true;
  $('btn-cancel-run').hidden = true;
  document
    .querySelectorAll('button[data-act="run"], #btn-run-all, #btn-login')
    .forEach((b) => (b.disabled = false));
  try {
    await api('POST', '/api/cancel');
    await pollStatus();
    await loadSources();
    await loadLogs();
  } catch (e) {
    alert(e.message);
  }
};
$('btn-run-all').onclick = async () => {
  try {
    await api('POST', '/api/run-all');
    await pollStatus();
  } catch (e) {
    alert(e.message);
  }
};
$('form-save').onclick = saveForm;
$('form-cancel').onclick = () => dialog.close();
$('restore-cancel').onclick = () => $('restore-dialog').close();
$('f-key-check').onclick = async () => {
  const result = $('f-key-check-result');
  const id = $('f-id').value;
  if (!id) {
    result.style.color = 'var(--muted)';
    result.textContent = 'Save and run this source once first, then check.';
    return;
  }
  const keys = $('f-primaryKeys').value.split(',').map((k) => k.trim()).filter(Boolean);
  result.style.color = 'var(--muted)';
  result.textContent = 'Checking the latest download...';
  try {
    const r = await api('POST', `/api/sources/${id}/check-key`, { primaryKeys: keys });
    if (!r.hasCsv) {
      result.style.color = 'var(--muted)';
      result.textContent = 'No downloaded data yet — run this source once.';
    } else if (keys.length === 0) {
      result.style.color = 'var(--muted)';
      result.textContent = `${r.totalRows} rows; no key set (full replace).`;
    } else if (r.unique) {
      result.style.color = 'var(--ok)';
      result.textContent = `Unique: ${r.totalRows} rows, 0 duplicate keys.`;
    } else {
      result.style.color = 'var(--warn)';
      result.textContent = `Not unique: ${r.duplicateRows} duplicate-key rows (${r.distinctKeys} distinct of ${r.totalRows}).`;
    }
  } catch (e) {
    result.style.color = 'var(--err)';
    result.textContent = e.message;
  }
};
$('rows').onclick = onRowClick;
$('f-type').onchange = syncSourceFields;
$('f-primaryKeys').oninput = syncSkipNullKeys;
$('f-add-extra').onclick = () => $('f-extras').appendChild(extraQueryBlock(null));

// ── Settings ──────────────────────────────────────────────────────────────
const settingsDialog = $('settings-dialog');

function setSettingsMsg(text, kind) {
  const el = $('settings-error');
  el.textContent = text;
  el.style.color = kind === 'ok' ? 'var(--ok)' : kind === 'info' ? 'var(--muted)' : 'var(--err)';
}

async function openSettings() {
  $('settings-error').textContent = '';
  const s = await api('GET', '/api/settings');
  $('s-ns-account').value = s.netsuite.accountId || '';
  $('s-ns-email').value = s.netsuite.email || '';
  $('s-ns-password').value = s.netsuite.password || '';
  $('s-ns-scriptid').value = s.netsuite.suiteqlScriptId || '3850';
  $('s-ns-deployid').value = s.netsuite.suiteqlDeployId || '1';
  $('s-sql-server').value = s.sql.server || '';
  $('s-sql-instance').value = s.sql.instance || '';
  $('s-sql-database').value = s.sql.database || '';
  $('s-sql-auth').value = s.sql.auth || 'sql';
  $('s-sql-user').value = s.sql.user || '';
  $('s-sql-password').value = s.sql.password || '';
  $('s-sql-domain').value = s.sql.domain || '';
  $('s-sql-port').value = s.sql.port || '';
  $('s-sql-encrypt').checked = !!s.sql.encrypt;
  $('s-sql-trust').checked = !!s.sql.trustServerCertificate;
  settingsDialog.showModal();
}

function readSettingsForm() {
  return {
    netsuite: {
      accountId: $('s-ns-account').value.trim(),
      email: $('s-ns-email').value.trim(),
      password: $('s-ns-password').value,
      suiteqlScriptId: $('s-ns-scriptid').value.trim() || '3850',
      suiteqlDeployId: $('s-ns-deployid').value.trim() || '1',
    },
    sql: {
      server: $('s-sql-server').value.trim(),
      instance: $('s-sql-instance').value.trim(),
      database: $('s-sql-database').value.trim(),
      auth: $('s-sql-auth').value,
      user: $('s-sql-user').value.trim(),
      password: $('s-sql-password').value,
      domain: $('s-sql-domain').value.trim(),
      port: $('s-sql-port').value.trim(),
      encrypt: $('s-sql-encrypt').checked,
      trustServerCertificate: $('s-sql-trust').checked,
    },
  };
}

async function persistSettings(close) {
  try {
    await api('PUT', '/api/settings', readSettingsForm());
    setSettingsMsg('', 'info');
    if (close) settingsDialog.close();
    await loadHealth();
    return true;
  } catch (e) {
    setSettingsMsg(e.message, 'err');
    return false;
  }
}

async function testSql() {
  setSettingsMsg('Saving and testing...', 'info');
  if (!(await persistSettings(false))) return;
  try {
    const r = await api('POST', '/api/settings/test-sql');
    if (r.ok) setSettingsMsg('SQL connection OK', 'ok');
    else setSettingsMsg('SQL failed: ' + (r.error || 'unknown error'), 'err');
  } catch (e) {
    setSettingsMsg('SQL failed: ' + e.message, 'err');
  }
}

$('btn-settings').onclick = openSettings;
$('settings-save').onclick = () => persistSettings(true);
$('settings-cancel').onclick = () => settingsDialog.close();
$('settings-test').onclick = testSql;

async function loadLogs() {
  try {
    const logs = await api('GET', '/api/logs');
    const out = $('log-output');
    out.textContent = logs.map((e) => `${new Date(e.ts).toLocaleTimeString()}  ${e.line}`).join('\n');
    if ($('log-panel').open) out.scrollTop = out.scrollHeight;
  } catch {
    /* ignore */
  }
}

async function init() {
  await loadSources();
  await loadHealth();
  await pollStatus();
  await loadLogs();
  setInterval(async () => {
    await pollStatus();
    await loadSources();
    await loadLogs();
  }, 3000);
  setInterval(loadHealth, 15000);
}
init();
