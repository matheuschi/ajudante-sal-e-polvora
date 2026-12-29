/* global SP, chrome */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const temChrome = typeof chrome !== 'undefined' && chrome.storage?.local;
const store = {
  get: async k => temChrome ? chrome.storage.local.get(k) : { [k]: JSON.parse(localStorage.getItem(k) || 'null') ?? undefined },
  set: async o => temChrome ? chrome.storage.local.set(o) : Object.entries(o).forEach(([k, v]) => localStorage.setItem(k, JSON.stringify(v)))
};
const mandar = msg => temChrome ? chrome.runtime.sendMessage(msg) : Promise.resolve({ ok: false, erro: 'fora da extensão' });

// ------------------------------------------------------------------ abas
$$('nav button').forEach(b => b.onclick = () => {
  $$('nav button').forEach(x => x.classList.toggle('ativa', x === b));
  $$('.aba').forEach(a => a.classList.toggle('ativa', a.id === 'aba-' + b.dataset.aba));
  location.hash = b.dataset.aba;
});
if (location.hash) $(`nav button[data-aba="${location.hash.slice(1)}"]`)?.click();

// ------------------------------------------------------------------ apoiar
$('#apPix').textContent = SP.APOIO.pix;
$('#apCapitao').textContent = SP.APOIO.capitao;
$('#btApoiar').onclick = () => $('#dlgApoio').showModal();
$('#apFechar').onclick = () => $('#dlgApoio').close();
$('#dlgApoio').onclick = e => { if (e.target === $('#dlgApoio')) $('#dlgApoio').close(); };
$('#apCopiar').onclick = async () => {
  try { await navigator.clipboard.writeText(SP.APOIO.pix); $('#apMsg').textContent = 'Chave copiada ✔ Cole no app do banco, em PIX → chave aleatória.'; }
  catch { $('#apMsg').textContent = 'Não consegui copiar: selecione o número acima.'; }
};
if (location.hash === '#apoiar') $('#dlgApoio').showModal();

let N = null;          // snapshot do jogo (/v1/eu/navio)
let NOMES = {};        // nomes dos itens (wiki)
let WIKI = null;       // custos dos prédios (wiki)
let ST = {};
let SNAP_EM = 0;    // quando o retrato do navio foi lido

async function carregarSnapshot() {
  const { snapshot, st, nomesItens } = { ...(await store.get('snapshot')), ...(await store.get('st')), ...(await store.get('nomesItens')) };
  const { atualizacao } = await store.get('atualizacao');
  $('#atualizacao').innerHTML = SP.faixaAtualizacao(atualizacao, temChrome ? chrome.runtime.getManifest().version : '0');
  ST = st || {};
  NOMES = nomesItens?.mapa || NOMES;
  if (snapshot?.dados) { N = snapshot.dados; SNAP_EM = snapshot.em || 0; }
  if (!N || Date.now() - (snapshot?.em || 0) > 5 * 60e3) {
    try {
      const r = await fetch(SP.API + '/eu/navio', { credentials: 'include' });
      if (r.ok) { N = await r.json(); SNAP_EM = Date.now(); }
    } catch { /* usa o que tem */ }
  }
  const s = $('#status');
  if (ST.status) {
    s.textContent = (ST.status.ok ? '● ' : '⚠ ') + ST.status.msg + ' · ' + SP.fmtQuando(ST.status.em);
    s.className = 'status ' + (ST.status.ok ? 'ok' : 'erro');
  } else s.textContent = N ? '● dados carregados' : '⚠ sem dados — abra o jogo e faça login';
}

$('#btAtualizar').onclick = async () => {
  $('#btAtualizar').disabled = true;
  await mandar({ tipo: 'atualizarAgora' });
  await carregarSnapshot();
  renderTudo();
  $('#btAtualizar').disabled = false;
};

// ------------------------------------------------------------------ SITUAÇÃO
function linha(a, b, cls = '') { return `<div class="linha"><span>${a}</span><span class="n ${cls}">${b}</span></div>`; }
const vazio = t => `<p class="suave">${t}</p>`;

function renderStatus() {
  if (!N) { $('#stViagem').innerHTML = vazio('Sem dados. Abra o jogo e faça login.'); return; }
  const agora = Date.now();
  const nm = id => SP.esc(SP.nomeItem(id, NOMES));

  // nível: o jogo dá o XP que você tem no nível e quanto ele pede; o tempo usa o seu XP/h dos últimos 7 dias
  {
    const barra = (no, de) => `<div class="prog" style="width:100%;margin:4px 0 8px"><i style="width:${Math.min(100, Math.round(100 * no / Math.max(1, de)))}%"></i></div>`;
    const vs7 = VIAGENS.filter(x => x.chegadaMs > agora - 7 * 86400e3);
    const ms = vs7.reduce((a, x) => a + Math.max(0, x.chegadaMs - x.partidaMs), 0);
    const porHora = ms ? vs7.reduce((a, x) => a + (x.xp || 0), 0) / (ms / 3600e3) : 0;
    const nv = N.navio || {}, cs = nv.nivelDoCasco;
    let h = '';
    if (nv.xpDoNivel) {
      const falta = Math.max(0, nv.xpDoNivel - nv.xpNoNivel);
      h += linha(`<b>Capitão ${nv.nivel}</b>`, `${SP.fmtN(nv.xpNoNivel)} / ${SP.fmtN(nv.xpDoNivel)}`) + barra(nv.xpNoNivel, nv.xpDoNivel) +
        linha(`Faltam para o ${nv.nivel + 1}`, SP.fmtN(falta), 'ok') +
        (porHora ? linha('No seu ritmo (7 dias)', `~${SP.fmtDur(falta / porHora * 3600e3)} de mar · ${SP.fmtN(porHora)} XP/h`) : '');
    }
    if (cs?.xpDoNivel) h += linha(`<b>Navio ${cs.nivel}</b>`, `${SP.fmtN(cs.xpNoNivel)} / ${SP.fmtN(cs.xpDoNivel)}`) + barra(cs.xpNoNivel, cs.xpDoNivel) +
      linha(`Faltam para o ${cs.nivel + 1}`, SP.fmtN(Math.max(0, cs.xpDoNivel - cs.xpNoNivel)));
    $('#stNivel').innerHTML = h || vazio('Sem dados de nível.');
  }

  // viagem
  const v = N.viagem;
  if (v) {
    const fases = { navegando: 'indo para a zona', patrulha: 'na zona', voltando: 'voltando', atracado: 'atracado' };
    let h = linha('Zona', `${SP.esc(SP.bonito(v.zona || '?'))} ${v.setor || ''}`) + linha('Fase', fases[v.fase] || v.fase);
    if (v.partidaMs) h += linha('No mar há', SP.fmtDur(agora - v.partidaMs));
    if (v.fase === 'voltando' && v.chegadaMs) h += linha('Chega', `${SP.fmtHora(v.chegadaMs)} (em ${SP.fmtDur(v.chegadaMs - agora)})`, 'ok');
    if (v.bau) h += linha('Baú', `${v.bau.slots}/${v.bau.slotsMax} lugares · ${SP.fmtN(v.bau.peso)}/${SP.fmtN(v.bau.pesoMax)} peso`);
    if (v.cascoMax) h += linha('Casco', `${SP.fmtN(v.casco)}/${SP.fmtN(v.cascoMax)}`);
    if (v.paiol) h += linha('Paiol', `prov. ${SP.fmtN(v.paiol.provisoes)} · iscas ${SP.fmtN(v.paiol.iscas)} · munição ${SP.fmtN(v.paiol.municao)} · kits ${SP.fmtN(v.paiol.kits)}`);
    const itens = Object.entries(v.bau?.itens || {}).sort((a, b) => b[1] - a[1]);
    if (itens.length) h += `<div class="chips" style="margin-top:8px">${itens.map(([id, q]) => `<span class="chip">${nm(id)} ×${SP.fmtN(q)}</span>`).join('')}</div>`;
    $('#stViagem').innerHTML = h;
  } else {
    const u = N.ultima;
    $('#stViagem').innerHTML = vazio('Navio no porto.') + (u ? linha('Última volta', SP.fmtQuando(u.chegadaMs)) : '');
  }

  // ofícios
  let h = '';
  for (const p of N.profissoes || []) {
    const nome = SP.NOMES_PROFISSAO[p.profissao] || p.profissao;
    const fila = (p.fila || []).slice().sort((a, b) => a.termina - b.termina);
    const guard = Object.entries(p.guardado || {}).filter(([, q]) => q > 0);
    h += `<div class="linha"><b>${nome}</b> <span class="suave">nível ${p.nivel}</span></div>`;
    if (!fila.length) h += linha('<span class="suave">fila vazia</span>', '', 'falta');
    for (const e of fila) {
      const prod = nm(SP.produtoDaEncomenda(N, p.profissao, e));
      h += e.termina <= agora ? linha(prod, 'pronto ✔', 'ok') : linha(prod, `${SP.fmtHora(e.termina)} (${SP.fmtDur(e.termina - agora)})`);
    }
    if (guard.length) h += linha('<span class="suave">guardado</span>', guard.map(([id, q]) => `${nm(id)} ×${q}`).join(', '));
  }
  $('#stOficios').innerHTML = h || vazio('Nenhum ofício.');

  // obras
  const pr = N.porto?.predios || {};
  const obras = Object.entries(pr).filter(([, p]) => p.obraFimMs).sort((a, b) => a[1].obraFimMs - b[1].obraFimMs);
  $('#stObras').innerHTML = obras.length ? obras.map(([id, p]) => linha(`${SP.NOMES_PREDIO[id] || id} → ${p.nivel + 1}`,
    p.obraFimMs <= agora ? 'pronta ✔' : `${SP.fmtQuando(p.obraFimMs)} (${SP.fmtDur(p.obraFimMs - agora)})`, p.obraFimMs <= agora ? 'ok' : '')).join('')
    + linha('<span class="suave">construtores</span>', `${obras.filter(([, p]) => p.obraFimMs > agora).length}/${N.porto.construtores}`)
    : vazio('Nenhuma obra em andamento.') + linha('Construtores livres', N.porto?.construtores ?? '?');

  // eventos
  const evs = (ST.eventos || []).filter(e => e.fimMs > agora).sort((a, b) => a.inicioMs - b.inicioMs).slice(0, 8);
  $('#stEventos').innerHTML = evs.length ? evs.map(e => linha(`${SP.esc(e.nome)} ${e.euInscrito ? '✔' : ''}`, `${SP.fmtQuando(e.inicioMs)} (${SP.fmtDur(e.inicioMs - agora)})`)).join('')
    : vazio('Sem eventos carregados ainda.');
  if (ST.chamada) $('#stEventos').innerHTML += linha('📅 Chamada do dia', ST.chamada.pegouHoje ? 'pega ✔' : 'ainda não pegou', ST.chamada.pegouHoje ? 'ok' : 'falta');
  { const [t, c] = SP.situacaoDaAba(ST, agora); $('#stEventos').innerHTML += linha('🦜 Aviso do Papagaio', t, c); }
  renderFarm();
  const pl = (ST.papagaioLog || []).slice(-3).reverse();
  const ICONE_ACHADO = { planta: '🌱', peca: '⚙️', reliquia: '🏺', navio_forjado: '⚓' };
  const ach = (ST.achadosLog || []).slice(-5).reverse();
  $('#stPapagaio').innerHTML = (ach.length ? ach.map(x => linha(`${ICONE_ACHADO[x.tipo] || ''} ${SP.esc(x.capitao)} · ${nm(x.item)}`, SP.fmtQuando(x.em))).join('') : vazio('Nenhum achado (planta, peça, relíquia, forja lendária) ouvido ainda.'))
    + (pl.length ? pl.map(x => `<div class="linha"><span>🏴‍☠️ ${SP.fmtQuando(x.em)} · ${SP.esc(SP.nomeZona(x.zona))} · ${x.tipo || 'tipo ?'}</span></div><div class="suave" style="font-family:monospace;font-size:11px;word-break:break-all">${SP.esc(x.trecho || '')}</div>`).join('')
    : vazio('Nenhum aviso de Boss Global capturado ainda.'));
  const b = ST.boss;
  if (b) {
    const est = { ativo: 'ativo agora', derrotado: 'derrotado', expirado: 'fugiu' }[b.status] || (b.inicioMs > agora ? `chega ${SP.fmtHora(b.inicioMs)}` : b.status);
    $('#stEventos').innerHTML += linha(`🦜 ${SP.esc(b.nome || 'Boss Global')} · ${SP.esc(SP.nomeZona(b.zona))}`, est + (b.meusBaus ? ` · seus baús: ${b.meusBaus}` : ''), b.status === 'ativo' ? 'ok' : '');
  }
  if (N.armazem?.slotsMax) $('#stEventos').innerHTML += linha('🏚️ Armazém', `${N.armazem.slots}/${N.armazem.slotsMax} lugares (${Math.round(100 * N.armazem.slots / N.armazem.slotsMax)}%)`);

  // expedição
  {
    const x = ST.exped || {}, a = x.ativa, r = x.relatorio;
    let e = '';
    if (r) e += linha(`<b>${SP.esc(r.nome)}</b>`, r.estado === 'falhou' ? 'falhou: veja o relatório' : 'terminou ✔ resgate o espólio', r.estado === 'falhou' ? 'falta' : 'ok');
    if (a) e += linha(`<b>${SP.esc(a.nome)}</b>`, { votacao: 'votação aberta', estendida: 'extensão em curso' }[a.estado] || 'em travessia') +
      (a.prazoMs ? linha(a.estado === 'votacao' ? 'Votação fecha' : a.estado === 'estendida' ? 'Termina' : 'Chega ao objetivo', a.prazoMs > agora ? `${SP.fmtQuando(a.prazoMs)} (${SP.fmtDur(a.prazoMs - agora)})` : 'agora') : '');
    if (x.fila) e += linha('Fila', x.fila.estado === 'confirmando' ? 'grupo completo: aceite!' : `procurando grupo (Tier ${x.fila.tier || '?'})`);
    $('#stExped').innerHTML = e || vazio(x.lidoEm ? 'Nenhuma expedição em andamento.' : 'Ainda não li as Expedições.');
  }

  // produção
  $('#stProducao').innerHTML = SP.PREDIOS_PRODUCAO.filter(id => pr[id]).map(id =>
    linha(`${SP.NOMES_PREDIO[id]} <span class="suave">nv ${pr[id].nivel}</span>`, pr[id].coletadoMs ? `coletado há ${SP.fmtDur(agora - pr[id].coletadoMs)}` : '—')).join('')
    || vazio('Nenhum prédio de produção.');

  // pratos e buffs
  const pratos = (N.navio?.pratos || []).map(p => linha(`${nm(p.peixe)} <span class="suave">${p.efeito} +${Math.round(p.valor * 100)}%</span>`, p.expiraEm > agora ? `acaba ${SP.fmtHora(p.expiraEm)} (${SP.fmtDur(p.expiraEm - agora)})` : 'acabou', p.expiraEm > agora ? '' : 'falta'));
  const buffs = (N.navio?.buffsDeProducao || []).map(b => linha(nm(b.item), b.ateMs > agora ? `até ${SP.fmtQuando(b.ateMs)}` : 'acabou'));
  if (N.escudoAteMs > agora) buffs.push(linha('🛡️ Escudo PvP', `até ${SP.fmtHora(N.escudoAteMs)}`));
  $('#stBuffs').innerHTML = [...pratos, ...buffs].join('') || vazio('Nada ativo.');
}

// ------------------------------------------------------------------ AO VIVO
// Tudo vem do último retrato do navio (com o jogo aberto, chega a cada leitura que o próprio jogo faz)
// e do que o service worker anota: XP no começo da viagem, amostras para o ritmo e a janela do dia.
const durMs = ms => ms < 60e3 ? Math.max(0, Math.round(ms / 1000)) + 's' : SP.fmtDur(ms);
function medidor(rot, val, no, de, sub, baixo = false) {
  const pct = de > 0 ? Math.max(0, Math.min(100, Math.round(100 * no / de))) : 0;
  return `<div class="cartao medidor"><div class="rot">${rot}</div><div class="val">${val}</div>` +
    `<div class="prog${baixo ? ' baixo' : ''}" style="width:100%;margin:4px 0 6px"><i style="width:${pct}%"></i></div><div class="sub">${sub}</div></div>`;
}
function ritmoRecente(am, minutos = 10) {
  if (!am?.length) return null;
  const fim = am[am.length - 1], ini = am.find(a => fim.em - a.em <= minutos * 60e3) || am[0];
  const h = (fim.em - ini.em) / 3600e3;
  if (h < 1 / 60) return null;   // menos de 1 min de amostras
  return { xp: (fim.xp - ini.xp) / h, ouro: Math.max(0, fim.ouro - ini.ouro) / h, min: Math.round(h * 60) };
}
function renderVivo() {
  if (!$('#aba-vivo')) return;
  if (!N?.navio) { $('#vvTopo').innerHTML = vazio('Sem dados. Abra o jogo e faça login: o painel se atualiza sozinho a cada leitura.'); return; }
  const agora = Date.now(), nv = N.navio, v = N.viagem, cs = nv.nivelDoCasco;
  const nm = id => SP.esc(SP.nomeItem(id, NOMES));
  const idade = agora - (SNAP_EM || agora);
  const fases = { navegando: 'indo para a zona', patrulha: 'na zona', voltando: 'voltando', atracado: 'atracado' };

  // topo
  let onde = v ? `${SP.esc(SP.nomeZona(v.zona))}${v.setor ? ' · ' + SP.esc(v.setor) : ''} &nbsp;/&nbsp; ${SP.NOME_MODO[SP.modoDaViagem(v)] || ''} &nbsp;·&nbsp; ${fases[v.fase] || SP.esc(v.fase || '')}` : '⚓ Navio no porto';
  if (v?.fase === 'voltando' && v.chegadaMs) onde += ` · chega ${SP.fmtHora(v.chegadaMs)} (em ${SP.fmtDur(v.chegadaMs - agora)})`;
  $('#vvTopo').innerHTML = `<div class="onde"><span class="pulso${idade > 6 * 60e3 ? ' velho' : ''}"></span>${onde}</div>` +
    `<div><span class="grande">${SP.fmtN(nv.ouro)}</span> <span class="suave">ouro no bolso</span></div>` +
    (v ? `<div><span class="grande">+${SP.fmtN(v.ouroEventos || 0)}</span> <span class="suave">ouro nesta viagem</span></div>` : '') +
    (v?.partidaMs ? `<div><span class="grande">${SP.fmtDur(agora - v.partidaMs)}</span> <span class="suave">no mar</span></div>` : '') +
    `<div class="suave" style="margin-left:auto">leitura há ${durMs(idade)} · ${SP.fmtHora(SNAP_EM || agora)}</div>`;

  // medidores
  let m = '';
  if (nv.xpDoNivel) m += medidor(`Capitão · nv ${nv.nivel}`, `${SP.fmtN(nv.xpNoNivel)} / ${SP.fmtN(nv.xpDoNivel)}`, nv.xpNoNivel, nv.xpDoNivel, `faltam ${SP.fmtN(Math.max(0, nv.xpDoNivel - nv.xpNoNivel))} XP`);
  if (cs?.xpDoNivel) m += medidor(`Navio · nv ${cs.nivel}`, `${SP.fmtN(cs.xpNoNivel)} / ${SP.fmtN(cs.xpDoNivel)}`, cs.xpNoNivel, cs.xpDoNivel, `faltam ${SP.fmtN(Math.max(0, cs.xpDoNivel - cs.xpNoNivel))} XP`);
  if (v?.bau) {
    const b = v.bau, pp = b.pesoMax ? b.peso / b.pesoMax : 0, ps = b.slotsMax ? b.slots / b.slotsMax : 0;
    m += medidor('Baú', `${SP.fmtN(b.peso)} / ${SP.fmtN(b.pesoMax)}`, Math.max(pp, ps), 1, `${Math.round(100 * Math.max(pp, ps))}% · ${b.slots} de ${b.slotsMax} lugares`, Math.max(pp, ps) >= .9);
  }
  if (v?.cascoMax) m += medidor('Casco', `${SP.fmtN(v.casco)} / ${SP.fmtN(v.cascoMax)}`, v.casco, v.cascoMax, `${Math.round(100 * v.casco / v.cascoMax)}% · ${SP.fmtN(v.cascoMax - v.casco)} de dano`, v.casco / v.cascoMax < .3);
  $('#vvMedidores').innerHTML = m;

  // esta viagem
  const vivo = ST.vivo && v && ST.vivo.partidaMs === v.partidaMs ? ST.vivo : null;
  let h = '';
  if (v) {
    if (vivo) {
      const xpV = nv.xp - vivo.xp0, horas = (agora - (vivo.parcial ? vivo.desdeMs : v.partidaMs)) / 3600e3;
      h += linha(`XP${vivo.parcial ? ` <span class="suave">(desde ${SP.fmtHora(vivo.desdeMs)})</span>` : ''}`, '+' + SP.fmtN(xpV), 'ok');
      if (horas > 0.02) h += linha('XP/h na viagem', SP.fmtN(xpV / horas));
      const r = ritmoRecente(vivo.amostras);
      if (r) {
        h += linha(`Ritmo agora <span class="suave">(últimos ${r.min} min)</span>`, `${SP.fmtN(r.xp)} XP/h · ${SP.fmtN(r.ouro)} ouro/h`);
        if (nv.xpDoNivel && r.xp > 0) h += linha(`Nível ${nv.nivel + 1} nesse ritmo`, '~' + SP.fmtDur((nv.xpDoNivel - nv.xpNoNivel) / r.xp * 3600e3));
      }
    } else h += vazio('Contando o XP a partir da próxima leitura.');
    const ouroV = v.ouroEventos || 0, hv = v.partidaMs ? (agora - v.partidaMs) / 3600e3 : 0;
    h += linha('Ouro de eventos', `+${SP.fmtN(ouroV)}${hv > 0.02 ? ` · ${SP.fmtN(ouroV / hv)}/h` : ''}`);
    const p = v.paiol;
    if (p) {
      const dura = (q, porMin) => porMin > 0 ? ` · ${SP.fmtDur(q / porMin * 60e3)}` : '';
      h += `<div class="linha" style="margin-top:8px"><b>Paiol</b></div>` +
        linha('Provisões', SP.fmtN(p.provisoes) + dura(p.provisoes, p.provisoesPorMinuto)) +
        linha('Munição', SP.fmtN(p.municao) + dura(p.municao, p.municaoPorMinuto)) +
        linha('Iscas', SP.fmtN(p.iscas)) + linha('Kits de reparo', SP.fmtN(p.kits));
    }
  } else {
    const u = N.ultima;
    h = vazio('Navio no porto.') + (u?.chegadaMs ? linha('Última volta', SP.fmtQuando(u.chegadaMs)) : '');
  }
  $('#vvViagem').innerHTML = h;

  // hoje (a mesma janela do Resumo do dia, que vira na hora do resumo)
  const R = ST.resumo;
  const desde = R?.desdeMs || (agora - 24 * 3600e3);
  $('#vvDesde').textContent = `desde ${SP.fmtQuando(desde)}`;
  const vs = VIAGENS.filter(x => x.chegadaMs > desde && x.chegadaMs <= agora && x.partidaMs !== v?.partidaMs);
  const msDe = x => Math.max(0, (x.chegadaMs || 0) - (x.partidaMs || 0));
  const ouroDe = x => (x.ouroEventos || 0) + (x.ouroPeixes || 0) + (x.ouroMercante || 0);
  const atual = v?.partidaMs ? { modo: SP.modoDaViagem(v), ms: agora - Math.max(v.partidaMs, desde), ouro: v.ouroEventos || 0 } : null;
  const xpHoje = Number.isFinite(R?.xp) ? nv.xp - R.xp : vs.reduce((a, x) => a + (x.xp || 0), 0);
  const msMar = vs.reduce((a, x) => a + msDe(x), 0) + (atual?.ms || 0);
  h = linha('XP', '+' + SP.fmtN(xpHoje), 'ok');
  if (msMar > 0) h += linha('XP/h no mar', SP.fmtN(xpHoje / (msMar / 3600e3)));
  if (R?.nivel && nv.nivel > R.nivel) h += linha('Níveis do capitão', `+${nv.nivel - R.nivel} 🎉`);
  if (R?.casco && cs?.nivel > R.casco) h += linha('Níveis do navio', `+${cs.nivel - R.casco}`);
  h += linha('Viagens', `${vs.length}${atual ? ' + 1 em andamento' : ''} · ${SP.fmtDur(msMar)} no mar`);
  for (const modo of ['caca', 'pesca']) {
    const g = vs.filter(x => SP.modoDaViagem(x) === modo);
    const comAtual = atual?.modo === modo;
    if (!g.length && !comAtual) continue;
    const ms = g.reduce((a, x) => a + msDe(x), 0) + (comAtual ? atual.ms : 0);
    const ouro = g.reduce((a, x) => a + ouroDe(x), 0) + (comAtual ? atual.ouro : 0);
    h += linha(`&nbsp;&nbsp;${SP.NOME_MODO[modo]}`, `${g.length}${comAtual ? '+1' : ''} · ${SP.fmtDur(ms)} · 💰 ${SP.fmtN(ouro)}`);
  }
  const ouroViagens = vs.reduce((a, x) => a + ouroDe(x), 0) + (atual?.ouro || 0);
  h += linha('Ouro das viagens', '+' + SP.fmtN(ouroViagens));
  if (Number.isFinite(R?.ouro)) { const d = nv.ouro - R.ouro; h += linha('Ouro no bolso', `${SP.fmtN(R.ouro)} → ${SP.fmtN(nv.ouro)} (${d >= 0 ? '+' : ''}${SP.fmtN(d)})`, d >= 0 ? 'ok' : 'falta'); }
  const rels = vs.flatMap(x => Array.isArray(x.reliquias) ? x.reliquias : []);
  if (rels.length) h += linha('🏺 Relíquias', rels.map(r => nm(typeof r === 'string' ? r : (r?.id || r?.item || '?'))).join(', '));
  if (R?.obras?.length) h += linha('🏗️ Obras prontas', R.obras.map(SP.esc).join(', '));
  $('#vvHoje').innerHTML = h;

  // tudo que veio: viagens do dia + o que está no baú agora
  const soma = {};
  for (const x of vs) for (const [id, q] of Object.entries(x.coletado || {})) soma[id] = (soma[id] || 0) + (Number(q) || 0);
  for (const [id, q] of Object.entries(v?.bau?.itens || {})) soma[id] = (soma[id] || 0) + (Number(q) || 0);
  const tudo = Object.entries(soma).filter(([, q]) => q > 0).sort((a, b) => b[1] - a[1]);
  $('#vvItens').innerHTML = tudo.length ? tudo.map(([id, q]) => `<span class="chip">${nm(id)} ×${SP.fmtN(q)}</span>`).join('') : vazio('Nada ainda hoje.');
}

// ------------------------------------------------------------------ CALCULADORA
function renderFarm() {
  const f = ST.farm, el = $('#stFarm'), bt = $('#btnFarm');
  if (!el) return;
  const nm = NOMES || {};
  if (f?.ativo) {
    const total = Object.values(f.reliquias || {}).reduce((a, b) => a + b, 0);
    el.innerHTML = linha('Ligado há', SP.fmtDur(Date.now() - f.inicioMs), 'ok') +
      linha('🗺️ Mapas usados', `${SP.fmtN(f.mapasUsados)}${f.mapasUltimo != null ? ` · restam ${SP.fmtN(f.mapasUltimo)}` : ''}`) +
      linha('⛵ Viagens', f.viagens) +
      linha('🏺 Relíquias', total + (total && f.mapasUsados ? ` · 1 a cada ${(f.mapasUsados / total).toFixed(1).replace('.', ',')} mapas` : '')) +
      Object.entries(f.reliquias || {}).sort((a, b) => b[1] - a[1]).map(([id, q]) => linha('&nbsp;&nbsp;• ' + SP.esc(SP.nomeItem(id, nm)), '×' + q)).join('');
    bt.textContent = 'Encerrar e mandar resumo';
  } else {
    const h = (ST.farmHistorico || []).slice(-1)[0];
    el.innerHTML = vazio('Ligue antes de começar: conta os Mapas de ilha gastos e as relíquias que saírem até você encerrar.') +
      (h ? linha('Último farm', `${SP.fmtN(h.mapasUsados)} mapas · ${Object.values(h.reliquias).reduce((a, b) => a + b, 0)} relíquia(s)`) : '');
    bt.textContent = 'Ligar modo farm';
  }
  bt.onclick = async () => {
    bt.disabled = true;
    await mandar({ tipo: f?.ativo ? 'farmEncerrar' : 'farmIniciar' });
    await carregarSnapshot(); renderStatus(); bt.disabled = false;
  };
}

// Lê os níveis de uma página de prédio da wiki. A wiki já mudou de formato (era tabela, hoje é uma
// lista de cartões "Nível N · Ouro · Tempo · Materiais"); entende os dois.
const WIKI_VERSAO = 2;
const numWiki = s => Number(String(s).replace(/\./g, '').replace(',', '.')) || 0;
const minutosWiki = s => { let m = 0; const d = s.match(/(\d+)\s*d\b/), h = s.match(/(\d+)\s*h\b/), mi = s.match(/(\d+)\s*min/); if (d) m += d[1] * 1440; if (h) m += h[1] * 60; if (mi) m += +mi[1]; return m; };
function materiaisDe(el) {
  const mats = {};
  for (const a of el.querySelectorAll('a[href^="/wiki/itens/"]')) {
    // a quantidade fica logo antes do link (no mesmo "chip")
    const q = (a.previousElementSibling?.textContent || a.parentElement?.textContent || '').match(/([\d.]+)/);
    if (!q) continue;
    const k = SP.chave(a.getAttribute('href').split('/').pop());
    mats[k] = (mats[k] || 0) + numWiki(q[1]);
    NOMES[k] = NOMES[k] || a.textContent.trim();
  }
  return mats;
}
function niveisDaPagina(d) {
  const niveis = [];
  const tab = d.querySelector('table');
  if (tab) {
    for (const tr of tab.querySelectorAll('tbody tr')) {
      const td = tr.querySelectorAll('td');
      niveis.push({ nivel: numWiki(td[0].textContent), ouro: numWiki(td[1].textContent), mats: td[2] ? materiaisDe(td[2]) : {}, min: minutosWiki(td[3]?.textContent || ''), da: td[4]?.textContent.trim() || '' });
    }
    return niveis;
  }
  for (const li of d.querySelectorAll('li')) {
    const titulo = [...li.querySelectorAll('span')].find(s => /^\s*N[ií]vel\s*\d+\s*$/.test(s.textContent));
    if (!titulo) continue;
    const valor = rotulo => {
      const sp = [...li.querySelectorAll('span')].find(s => s.firstChild?.textContent?.trim().startsWith(rotulo) && s.querySelector('strong'));
      return sp?.querySelector('strong').textContent || '';
    };
    niveis.push({ nivel: numWiki(titulo.textContent.match(/\d+/)[0]), ouro: numWiki(valor('Ouro')), mats: materiaisDe(li), min: minutosWiki(valor('Tempo')), da: '' });
  }
  return niveis;
}

async function carregarWiki() {
  const { wikiPredios } = await store.get('wikiPredios');
  if (wikiPredios?.v === WIKI_VERSAO && Date.now() - wikiPredios.em < 24 * 3600e3 && Object.values(wikiPredios.dados).some(p => p.niveis.length)) return wikiPredios.dados;
  const parser = new DOMParser();
  const doc = async url => parser.parseFromString(await fetch(SP.SITE + url).then(r => r.text()), 'text/html');
  const lista = await doc('/wiki/predios');
  const slugs = [...new Set([...lista.querySelectorAll('a[href^="/wiki/predios/"]')].map(a => a.getAttribute('href').split('/').pop()))];
  const dados = {};
  await Promise.all(slugs.map(async slug => {
    const d = await doc('/wiki/predios/' + slug);
    dados[slug] = { nome: d.querySelector('h1')?.textContent.trim() || slug, niveis: niveisDaPagina(d) };
  }));
  if (!Object.values(dados).some(p => p.niveis.length)) throw new Error('a wiki mudou de formato e não achei os níveis dos prédios');
  await store.set({ wikiPredios: { v: WIKI_VERSAO, em: Date.now(), dados } });
  return dados;
}

// estado da calculadora: { alvo: {slug: nivel}, bau: bool, soFalta: bool }
let CALC = { alvo: {}, bau: true, soFalta: false, talentoPct: null };

// ---------- tempo real das obras ----------
// O jogo aplica os descontos multiplicando (conferido em obras reais: Canteiro 7 e Caderno deram 0,75 × 0,975):
//   tempo = wiki × (1 − 5% por nível do Canteiro acima do 2) × (1 − talentos) × 0,975 se completou os peixes de um mar
// O desconto dos talentos não vem nos dados do navio: é medido numa obra em andamento (início e fim) ou digitado.
function fatoresObra() {
  const cant = N?.porto?.predios?.canteiro?.nivel || 0;
  const canteiro = cant > 2 ? 0.05 * (cant - 2) : 0;
  const mar = N?.porto?.reducaoDeObraDoMar ? 0.025 : 0;
  const medido = talentoMedido(canteiro, mar);
  const talento = CALC.talentoPct != null ? CALC.talentoPct / 100 : (medido?.pct ?? 0) / 100;
  return { canteiro, cantNivel: cant, mar, talento, medido, f: (1 - canteiro) * (1 - talento) * (1 - mar) };
}
function talentoMedido(canteiro, mar) {
  if (!WIKI) return null;
  const pr = N?.porto?.predios || {};
  const amostras = [];
  for (const [slug, p] of Object.entries(pr)) {
    if (!p.obraInicioMs || !p.obraFimMs || slug === 'centro' || slug === 'farol' || slug === 'canteiro') continue;
    const nv = (WIKI[slug]?.niveis || []).find(x => x.nivel === (p.nivel || 0) + 1);
    if (!nv?.min) continue;
    const real = (p.obraFimMs - p.obraInicioMs) / (nv.min * 60e3);
    const t = 1 - real / ((1 - canteiro) * (1 - mar));
    if (t > -0.02 && t < 0.9) amostras.push({ slug, t });
  }
  if (!amostras.length) return null;
  const t = amostras.reduce((a, b) => a + b.t, 0) / amostras.length;
  return { pct: Math.max(0, Math.round(t * 100)), de: amostras.map(a => SP.NOMES_PREDIO[a.slug] || a.slug) };
}

function nivelAtual(slug) {
  const p = N?.porto?.predios?.[slug];
  if (!p) return 0;
  return p.nivel + (p.obraFimMs && p.obraFimMs > Date.now() ? 1 : 0); // obra rodando já foi paga
}

function custo(slug, de, ate) {
  const t = { ouro: 0, min: 0, mats: {} };
  for (const nv of WIKI[slug]?.niveis || []) {
    if (nv.nivel > de && nv.nivel <= ate) {
      t.ouro += nv.ouro; t.min += nv.min;
      for (const [k, q] of Object.entries(nv.mats)) t.mats[k] = (t.mats[k] || 0) + q;
    }
  }
  return t;
}

function estoque() {
  const tem = {};
  const somar = itens => { for (const [id, q] of Object.entries(itens || {})) { const k = SP.chave(id); tem[k] = (tem[k] || 0) + q; } };
  somar(N?.armazem?.itens);
  if (CALC.bau) somar(N?.viagem?.bau?.itens);
  return tem;
}

function renderCalc() {
  if (!WIKI) { $('#tPredios tbody').innerHTML = `<tr><td colspan="5" class="suave">Carregando a wiki…</td></tr>`; return; }
  const slugs = Object.keys(WIKI).filter(s => WIKI[s].niveis.length);
  const ordem = Object.keys(SP.NOMES_PREDIO);
  const pos = s => { const i = ordem.indexOf(s.replace(/_\d+$/, '')); return i < 0 ? 999 : i; };
  slugs.sort((a, b) => pos(a) - pos(b) || a.localeCompare(b));
  const tb = $('#tPredios tbody');
  tb.innerHTML = '';
  const F = fatoresObra();
  for (const slug of slugs) {
    const atual = nivelAtual(slug);
    const max = Math.max(...WIKI[slug].niveis.map(n => n.nivel));
    const alvo = Math.max(atual, Math.min(max, CALC.alvo[slug] ?? atual));
    const c = custo(slug, atual, alvo);
    const p = N?.porto?.predios?.[slug];
    const tr = document.createElement('tr');
    if (alvo > atual) tr.className = 'mudou';
    tr.innerHTML = `<td>${SP.esc(WIKI[slug].nome)}${p?.obraFimMs > Date.now() ? ' <span class="suave" title="obra em andamento">🏗️</span>' : ''}</td>
      <td class="n">${atual}${!p ? ' <span class="suave">(não tem)</span>' : ''}</td>
      <td><input type="number" min="${atual}" max="${max}" value="${alvo}" data-slug="${slug}"> <span class="suave">/${max}</span></td>
      <td class="n">${alvo > atual ? SP.fmtN(c.ouro) : ''}</td><td class="n">${alvo > atual ? `${SP.fmtDur(c.min * 60e3 * F.f)}<br><span class="suave" style="font-size:11px">wiki ${SP.fmtDur(c.min * 60e3)}</span>` : ''}</td>`;
    tb.appendChild(tr);
  }
  tb.querySelectorAll('input').forEach(i => i.onchange = () => { CALC.alvo[i.dataset.slug] = +i.value; salvarCalc(); renderCalc(); });

  // total
  const total = { ouro: 0, min: 0, mats: {} };
  let n = 0;
  for (const slug of slugs) {
    const atual = nivelAtual(slug), alvo = Math.max(atual, CALC.alvo[slug] ?? atual);
    if (alvo <= atual) continue;
    n++;
    const c = custo(slug, atual, alvo);
    total.ouro += c.ouro; total.min += c.min;
    for (const [k, q] of Object.entries(c.mats)) total.mats[k] = (total.mats[k] || 0) + q;
  }
  const tem = estoque();
  const ouroTem = N?.navio?.ouro || 0;
  const centroAlvo = Math.max(nivelAtual('centro'), CALC.alvo.centro ?? 0);
  const acimaDoCentro = slugs.filter(s => s !== 'centro' && (CALC.alvo[s] ?? 0) > centroAlvo && (CALC.alvo[s] ?? 0) > nivelAtual(s));
  const construtores = N?.porto?.construtores || 1;
  const pc = x => (x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
  $('#cDescontos').innerHTML =
    linha(`🛠️ Mestre Prumo (Canteiro nível ${F.cantNivel})`, F.canteiro ? '−' + pc(F.canteiro) : 'nada (só a partir do nível 3)') +
    linha('📖 Caderno: peixes de um mar completos', F.mar ? '−2,5%' : 'ainda não', F.mar ? '' : 'suave') +
    linha('🗺️ Talentos', '−' + pc(F.talento) + (CALC.talentoPct == null ? (F.medido ? ` <span class="suave">(medido: ${SP.esc(F.medido.de.join(', '))})</span>` : ' <span class="suave">(sem obra rodando para medir)</span>') : ' <span class="suave">(digitado)</span>')) +
    linha('<b>Tempo final</b>', `<b>${pc(F.f)} do tempo da wiki (−${pc(1 - F.f)})</b>`, 'ok');
  if (document.activeElement !== $('#cTalento')) $('#cTalento').value = CALC.talentoPct ?? '';
  $('#cTalento').placeholder = F.medido ? `auto: ${F.medido.pct}` : 'auto';
  $('#cResumo').innerHTML = n ? `
    ${linha('Prédios selecionados', n)}
    ${linha('Ouro', `${SP.fmtN(total.ouro)} <span class="suave">(tem ${SP.fmtN(ouroTem)})</span>`, ouroTem < total.ouro ? 'falta' : 'ok')}
    ${linha('Tempo somado (com seus descontos)', SP.fmtDur(total.min * 60e3 * F.f), 'ok')}
    ${linha('<span class="suave">sem desconto (wiki)</span>', SP.fmtDur(total.min * 60e3))}
    ${linha(`Com ${construtores} construtores em paralelo (aprox.)`, SP.fmtDur(total.min * 60e3 * F.f / construtores))}
    ${acimaDoCentro.length ? `<p class="falta">⚠ Acima do nível do Centro (${centroAlvo}): ${acimaDoCentro.map(s => WIKI[s].nome).join(', ')}</p>` : ''}
    `
    : vazio('Escolha um nível alvo maior que o atual em algum prédio.');

  const linhas = Object.entries(total.mats).map(([k, q]) => ({ k, q, t: tem[k] || 0 }))
    .map(x => ({ ...x, f: Math.max(0, x.q - x.t) }))
    .filter(x => !CALC.soFalta || x.f > 0)
    .sort((a, b) => (b.f > 0) - (a.f > 0) || b.q - a.q);
  $('#tMateriais tbody').innerHTML = linhas.map(x => {
    const pct = Math.min(100, Math.round(100 * x.t / x.q));
    return `<tr><td>${SP.esc(SP.nomeItem(x.k, NOMES))}</td><td class="n">${SP.fmtN(x.q)}</td><td class="n">${SP.fmtN(x.t)}</td>
      <td class="n ${x.f ? 'falta' : 'ok'}">${x.f ? SP.fmtN(x.f) : '✔'}</td>
      <td><div class="prog ${pct < 50 ? 'baixo' : ''}"><i style="width:${pct}%"></i></div></td></tr>`;
  }).join('');
  CALC._ultimo = { total, linhas, ouroTem };
}

async function salvarCalc() { const { _ultimo, ...c } = CALC; await store.set({ calc: c }); }

$('#cMais1').onclick = () => { for (const s of Object.keys(WIKI || {})) CALC.alvo[s] = Math.max(nivelAtual(s), CALC.alvo[s] ?? 0) + 1; salvarCalc(); renderCalc(); };
$('#cMax').onclick = () => { const c = nivelAtual('centro'); for (const s of Object.keys(WIKI || {})) if (s !== 'centro' && N?.porto?.predios?.[s]) CALC.alvo[s] = Math.max(nivelAtual(s), c); salvarCalc(); renderCalc(); };
$('#cLimpar').onclick = () => { CALC.alvo = {}; salvarCalc(); renderCalc(); };
$('#cBau').onchange = e => { CALC.bau = e.target.checked; salvarCalc(); renderCalc(); };
$('#cSoFalta').onchange = e => { CALC.soFalta = e.target.checked; salvarCalc(); renderCalc(); };
$('#cTalento').onchange = e => { const v = e.target.value.trim(); CALC.talentoPct = v === '' ? null : Math.min(90, Math.max(0, +v || 0)); salvarCalc(); renderCalc(); };
$('#cTelegram').onclick = async () => {
  const u = CALC._ultimo;
  if (!u || !u.linhas.length) return ($('#cMsg').textContent = 'Nada selecionado.');
  const alvos = Object.entries(CALC.alvo).filter(([s, a]) => a > nivelAtual(s)).map(([s, a]) => `${WIKI[s].nome} ${nivelAtual(s)}→${a}`);
  const falta = u.linhas.filter(x => x.f > 0);
  const txt = `🧮 <b>Obras planejadas</b>\n${alvos.map(SP.esc).join('\n')}\n\n💰 Ouro: ${SP.fmtN(u.total.ouro)} (falta ${SP.fmtN(Math.max(0, u.total.ouro - u.ouroTem))})\n\n` +
    (falta.length ? '<b>Falta:</b>\n' + falta.map(x => `• ${SP.esc(SP.nomeItem(x.k, NOMES))}: ${SP.fmtN(x.f)} <i>(${SP.fmtN(x.t)}/${SP.fmtN(x.q)})</i>`).join('\n') : '✅ Você já tem todos os materiais!');
  const cfg = await lerCfg();
  const r = await SP.telegram(cfg, txt);
  $('#cMsg').textContent = r.ok ? 'Enviado ✔' : r.erro;
};

// ------------------------------------------------------------------ VIAGENS
let VIAGENS = [];
function renderViagens() {
  const horas = +$('#vPeriodo').value;
  const desde = horas ? Date.now() - horas * 3600e3 : 0;
  const modo = $('#vModo').value;
  const vs = VIAGENS.filter(v => v.chegadaMs >= desde && (!modo || SP.modoDaViagem(v) === modo));
  const nm = id => SP.esc(SP.nomeItem(id, NOMES));

  // por zona
  const zonas = {};
  const totais = {};
  for (const v of vs) {
    const z = zonas[v.zona + '|' + SP.modoDaViagem(v)] ||= { zona: v.zona, modo: SP.modoDaViagem(v), n: 0, ms: 0, xp: 0, ouro: 0, itens: {} };
    z.n++; z.ms += Math.max(0, v.chegadaMs - v.partidaMs); z.xp += v.xp; z.ouro += v.ouroEventos;
    for (const [id, q] of Object.entries(v.coletado)) { z.itens[id] = (z.itens[id] || 0) + q; totais[id] = (totais[id] || 0) + q; }
  }
  $('#tZonas tbody').innerHTML = Object.values(zonas).sort((a, b) => a.modo.localeCompare(b.modo) || b.n - a.n).map(z => {
    const h = z.ms / 3600e3 || 1;
    const top = Object.entries(z.itens).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, q]) => `<span class="chip">${nm(id)} ${SP.fmtN(q / h)}/h</span>`).join(' ');
    return `<tr><td>${SP.esc(SP.nomeZona(z.zona))}</td><td>${SP.NOME_MODO[z.modo]}</td><td class="n">${z.n}</td><td class="n">${(z.ms / 3600e3).toFixed(1)}</td>
      <td class="n">${SP.fmtN(z.xp / h)}</td><td class="n">${SP.fmtN(z.ouro / h)}</td><td><div class="chips">${top}</div></td></tr>`;
  }).join('') || `<tr><td colspan="7" class="suave">Nenhuma viagem registrada no período. Elas aparecem aqui conforme o barco volta.</td></tr>`;

  $('#vTotais').innerHTML = Object.entries(totais).sort((a, b) => b[1] - a[1])
    .map(([id, q]) => `<span class="chip">${SP.EMOJI_RARIDADE[vs.find(v => v.raridades?.[id])?.raridades[id]] || ''} ${nm(id)} ×${SP.fmtN(q)}</span>`).join('') || vazio('—');

  $('#tViagens tbody').innerHTML = vs.slice().reverse().map(v => {
    const i = VIAGENS.indexOf(v);
    const top = Object.entries(v.coletado).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, q]) => `${nm(id)} ×${SP.fmtN(q)}`).join(', ');
    return `<tr><td>${SP.fmtQuando(v.chegadaMs)}</td><td>${SP.esc(SP.nomeZona(v.zona))} ${v.setor || ''}</td><td>${SP.NOME_MODO[SP.modoDaViagem(v)]}</td><td class="n">${SP.fmtDur(v.chegadaMs - v.partidaMs)}</td>
      <td class="n">${SP.fmtN(v.xp)}</td><td class="n">${SP.fmtN(v.ouroEventos)}</td><td class="suave">${top}</td>
      <td><button class="sec" data-reenviar="${i}" title="mandar no Telegram">📨</button></td></tr>`;
  }).join('');
  $$('[data-reenviar]').forEach(b => b.onclick = async () => {
    const r = await mandar({ tipo: 'reenviarRelatorio', indice: +b.dataset.reenviar });
    b.textContent = r?.ok ? '✔' : '✖';
  });
}
$('#vPeriodo').onchange = renderViagens;
$('#vModo').onchange = renderViagens;
$('#vExportar').onclick = () => {
  const ids = [...new Set(VIAGENS.flatMap(v => Object.keys(v.coletado)))].sort();
  const cab = ['partida', 'chegada', 'zona', 'setor', 'modo', 'minutos', 'xp', 'ouro_eventos', 'provisoes', 'iscas', ...ids];
  const lin = VIAGENS.map(v => [new Date(v.partidaMs).toISOString(), new Date(v.chegadaMs).toISOString(), v.zona, v.setor, SP.modoDaViagem(v),
    Math.round((v.chegadaMs - v.partidaMs) / 60000), v.xp, v.ouroEventos, v.provisoes, v.iscas, ...ids.map(i => v.coletado[i] || 0)]);
  const csv = [cab, ...lin].map(l => l.join(';')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = 'viagens-sal-e-polvora.csv';
  a.click();
};

// ------------------------------------------------------------------ CONFIG
const ROTULOS = {
  expedicao: '🧭 Expedição terminou (concluída ou falhou)',
  expedicaoVoto: '🧭 Expedição: votação aberta ou grupo da fila completo (15 min para aceitar)',
  fantasma: '👻 Ilha do Fantasma (0h e 12h, fica 30 min)',
  fantasmaMin: 'Ilha do Fantasma: avisar quantos minutos antes (0 = só quando emergir)',
  voltando: 'Barco iniciou a volta (com horário de chegada)',
  chegou: 'Barco atracou + relatório do que veio',
  oficios: 'Cada encomenda de ofício pronta',
  filaVazia: 'A fila de uma bancada acabou',
  obras: 'Obra de prédio terminou',
  eventos: 'Eventos com hora marcada (Serpente, Kraken, Corrida das Correntes)',
  eventosMin: 'Minutos de antecedência dos eventos',
  escudo: 'Escudo PvP acabou',
  pvp: 'Encontro PvP no mar',
  pratos: 'Prato da Taverna acabou',
  producaoHoras: 'Lembrar de coletar a produção após N horas (0 = não)',
  bauPct: 'Baú do navio passou de N% (0 = não)',
  cascoPct: 'Casco abaixo de N% (0 = não)',
  sessao: 'A sessão do jogo caiu (precisa logar de novo)',
  chamada: 'Lembrar da Chamada do dia se ainda não pegou',
  chamadaHora: 'A partir de que hora lembrar da Chamada (0–23)',
  armazemPct: 'Armazém passou de N% dos lugares (0 = não)',
  resumoDia: '📅 Resumo do dia no Telegram (XP, níveis, viagens, drops, obras e quanto falta para o próximo nível)',
  resumoHora: 'A que horas mandar o resumo do dia (0–23)',
  relatorioMinMin: 'Relatório só de viagens com N min ou mais (as curtas só avisam se vier relíquia; 0 = todas)',
  bossGlobal: 'Boss Global: aviso do Papagaio (5 min antes), quando surgir e o seu resultado',
  minhaPlanta: '🌱 Você pegou uma planta (qualquer raridade)',
  minhaPeca: '⚙️ Você pegou uma peça',
  minhaReliquia: '🏺 Você pegou uma relíquia (só quando o relatório da viagem estiver desligado; ligado, ela já sai em destaque nele)',
  papPlanta: '🦜 Papagaio: alguém pegou uma planta lendária',
  papPeca: '🦜 Papagaio: alguém pegou uma peça',
  papReliquia: '🦜 Papagaio: alguém pegou uma relíquia',
  papForja: '🦜 Papagaio: alguém forjou um navio lendário'
};
async function lerCfg() {
  const { cfg } = await store.get('cfg');
  return { ...SP.CFG_PADRAO, ...(cfg || {}), avisos: { ...SP.CFG_PADRAO.avisos, ...(cfg?.avisos || {}) } };
}
async function renderConfig() {
  const cfg = await lerCfg();
  $('#tgToken').value = cfg.telegramToken;
  $('#tgChat').value = cfg.telegramChat;
  $('#desktop').checked = cfg.desktop;
  $('#avisos').innerHTML = Object.entries(ROTULOS).map(([k, r]) => typeof SP.CFG_PADRAO.avisos[k] === 'number'
    ? `<label><input type="number" min="0" data-aviso="${k}" value="${cfg.avisos[k]}"> ${r}</label>`
    : `<label><input type="checkbox" data-aviso="${k}" ${cfg.avisos[k] ? 'checked' : ''}> ${r}</label>`).join('');
}
async function salvarCfg() {
  const cfg = await lerCfg();
  cfg.telegramToken = $('#tgToken').value.trim();
  cfg.telegramChat = $('#tgChat').value.trim();
  cfg.desktop = $('#desktop').checked;
  $$('[data-aviso]').forEach(i => cfg.avisos[i.dataset.aviso] = i.type === 'checkbox' ? i.checked : Math.max(0, +i.value || 0));
  await store.set({ cfg });
  return cfg;
}
$('#salvar').onclick = async () => { await salvarCfg(); $('#cfgMsg').textContent = 'Salvo ✔'; setTimeout(() => $('#cfgMsg').textContent = '', 2000); };
$('#tgDetectar').onclick = async () => {
  $('#tgMsg').textContent = 'Procurando…';
  try {
    const c = await SP.detectarChat($('#tgToken').value.trim());
    $('#tgChat').value = c.id;
    await salvarCfg();
    $('#tgMsg').textContent = `Achei: ${c.nome} (${c.id}). Salvo ✔`;
  } catch (e) { $('#tgMsg').textContent = e.message; }
};
$('#tgTestar').onclick = async () => {
  const cfg = await salvarCfg();
  const r = await SP.telegram(cfg, '🧭 <b>Ajudante do Sal &amp; Pólvora</b>\nTudo certo! Os avisos vão chegar aqui.');
  $('#tgMsg').textContent = r.ok ? 'Mensagem enviada ✔' : 'Erro: ' + r.erro;
};
$('#tgResumo').onclick = async () => {
  await salvarCfg();
  const r = await mandar({ tipo: 'resumoAgora' });
  $('#tgMsg').textContent = r?.ok ? 'Resumo enviado ✔ (a contagem do dia continua)' : 'Erro: ' + (r?.erro || '?');
};
$('#tgUltima').onclick = async () => {
  await salvarCfg();
  const r = await mandar({ tipo: 'reenviarRelatorio' });
  $('#tgMsg').textContent = r?.ok ? 'Relatório enviado ✔' : 'Erro: ' + (r?.erro || '?');
};


// ------------------------------------------------------------------ início
function renderTudo() { renderVivo(); renderStatus(); renderCalc(); renderViagens(); }
(async () => {
  CALC = { ...CALC, ...((await store.get('calc')).calc || {}) };
  $('#cBau').checked = CALC.bau; $('#cSoFalta').checked = CALC.soFalta;
  VIAGENS = (await store.get('viagens')).viagens || [];
  await renderConfig();
  await carregarSnapshot();
  renderTudo();
  try { WIKI = await carregarWiki(); } catch (e) { $('#tPredios tbody').innerHTML = `<tr><td colspan="5" class="falta">Não consegui ler a wiki: ${SP.esc(e.message)}</td></tr>`; }
  renderCalc();
  setInterval(async () => { await carregarSnapshot(); VIAGENS = (await store.get('viagens')).viagens || []; renderStatus(); renderViagens(); }, 60000);
  setInterval(renderStatus, 15000);
  setInterval(renderVivo, 5000);
  // ao vivo: cada leitura nova do navio (ou viagem que voltou) redesenha na hora
  if (temChrome) {
    let pend = null;
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local' || !(ch.snapshot || ch.st || ch.viagens)) return;
      clearTimeout(pend);
      pend = setTimeout(async () => {
        await carregarSnapshot();
        if (ch.viagens) VIAGENS = (await store.get('viagens')).viagens || [];
        renderVivo(); renderStatus();
      }, 300);
    });
  }
})();
