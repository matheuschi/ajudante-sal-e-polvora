/* global SP, chrome */
const abrir = aba => chrome.tabs.create({ url: chrome.runtime.getURL('painel.html' + (aba ? '#' + aba : '')) });
document.getElementById('abrir').onclick = () => abrir();
document.querySelectorAll('[data-aba]').forEach(b => b.onclick = () => abrir(b.dataset.aba));

(async () => {
  const { snapshot, st = {}, nomesItens, atualizacao } = await chrome.storage.local.get(['snapshot', 'st', 'nomesItens', 'atualizacao']);
  document.getElementById('atualizacao').innerHTML = SP.faixaAtualizacao(atualizacao, chrome.runtime.getManifest().version);
  const s = document.getElementById('status');
  if (st.status) { s.textContent = st.status.ok ? '● conectado' : '⚠ ' + st.status.msg; s.className = 'status ' + (st.status.ok ? 'ok' : 'erro'); }
  const bf = document.getElementById('farm');
  const ligado = !!st.farm?.ativo;
  if (ligado) {
    const rel = Object.values(st.farm.reliquias || {}).reduce((a, b) => a + b, 0);
    bf.textContent = `🏺 Encerrar farm (${st.farm.mapasUsados} mapas · ${rel} relíq.)`;
  }
  bf.onclick = async () => { bf.disabled = true; await chrome.runtime.sendMessage({ tipo: ligado ? 'farmEncerrar' : 'farmIniciar' }); location.reload(); };
  const n = snapshot?.dados;
  const r = document.getElementById('resumo');
  if (!n) { r.innerHTML = '<p class="suave">Sem dados ainda. Abra o jogo e faça login.</p>'; return; }
  const agora = Date.now();
  const L = [];
  const lin = (a, b) => `<div class="linha"><span>${a}</span><span class="n">${b}</span></div>`;
  { const [t, c] = SP.situacaoDaAba(st, agora); L.push(lin('🦜 Papagaio', `<span class="${c}">${t}</span>`)); }
  if (n.navio?.xpDoNivel) L.push(lin(`⭐ Nível ${n.navio.nivel}`, `faltam ${SP.fmtN(Math.max(0, n.navio.xpDoNivel - n.navio.xpNoNivel))} XP`));
  const v = n.viagem;
  if (v) {
    const fase = { navegando: 'indo', patrulha: 'na zona', voltando: 'voltando', atracado: 'atracado' }[v.fase] || v.fase;
    L.push(lin('⛵ ' + SP.esc(SP.bonito(v.zona || '?')), fase + (v.fase === 'voltando' && v.chegadaMs ? ' · chega ' + SP.fmtHora(v.chegadaMs) : '')));
    if (v.bau) L.push(lin('📦 Baú', `${v.bau.slots}/${v.bau.slotsMax}`));
  } else L.push(lin('⛵ Navio', 'no porto'));
  for (const p of n.profissoes || []) {
    const fila = p.fila || [];
    const prox = fila.filter(e => e.termina > agora).sort((a, b) => a.termina - b.termina)[0];
    const prontas = fila.filter(e => e.termina <= agora).length;
    L.push(lin('🔨 ' + (SP.NOMES_PROFISSAO[p.profissao] || p.profissao),
      !fila.length ? '<span class="falta">vazia</span>' : (prontas ? `<span class="ok">${prontas} pronta(s)</span> ` : '') + (prox ? SP.fmtDur(prox.termina - agora) : '')));
  }
  const obra = Object.entries(n.porto?.predios || {}).filter(([, p]) => p.obraFimMs > agora).sort((a, b) => a[1].obraFimMs - b[1].obraFimMs)[0];
  if (obra) L.push(lin('🏗️ ' + (SP.NOMES_PREDIO[obra[0]] || obra[0]), SP.fmtDur(obra[1].obraFimMs - agora)));
  const ev = (st.eventos || []).filter(e => e.inicioMs > agora).sort((a, b) => a.inicioMs - b.inicioMs)[0];
  if (ev) L.push(lin('🐉 ' + SP.esc(ev.nome), SP.fmtHora(ev.inicioMs)));
  r.innerHTML = L.join('');
  void nomesItens;
})();
