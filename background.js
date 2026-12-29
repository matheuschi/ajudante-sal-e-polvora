importScripts('lib.js');

// Estratégia (pensada para pedir o mínimo ao servidor do jogo):
//  - Com o jogo aberto, papagaio.js aproveita as respostas de /v1/eu/navio que o PRÓPRIO jogo já recebe
//    e repassa para cá: nenhuma leitura extra.
//  - Sem dados recentes da aba, o service worker lê /v1/eu/navio no máximo a cada 5 min, e um pouco antes
//    só quando há algo marcado (fila de ofício, obra, chegada do barco, evento).
//  - O alarme de 1 min confere o relógio localmente; o único pedido que ele faz sozinho é o do Boss Global,
//    que é pequeno e sai no máximo a cada 2 min (o boss não tem horário fixo).
//  - Os avisos usam "janelas": um aviso dispara quando o horário dele fica entre a leitura anterior
//    e a atual. Assim nada se repete e, se o PC ficou desligado, os avisos atrasados saem quando voltar.

const MAX_ATRASO_MS = 12 * 3600 * 1000;    // não manda aviso de coisas com mais de 12 h de atraso
const LEITURA_A_CADA_MS = 5 * 60 * 1000;   // leitura do navio sem o jogo aberto
const EVENTOS_A_CADA_MS = 30 * 60 * 1000;  // eventos e Chamada do dia
const BOSS_A_CADA_MS = 2 * 60 * 1000;      // /boss-global/atual: a luta dura só 5 a 10 min, então 5 min era tarde demais
const SEM_SESSAO_ESPERA_MS = 30 * 60 * 1000; // deslogado: tenta de novo só a cada 30 min

chrome.runtime.onInstalled.addListener(async () => {
  iniciar();
  chrome.storage.local.remove(['cla', 'claProgresso']).catch(() => {}); // a aba Clã saiu
  // O Chrome não coloca a extensão nas abas que já estavam abertas: elas precisam de F5.
  try {
    const abas = await chrome.tabs.query({ url: 'https://salepolvora.com.br/jogar*' });
    if (abas.length) {
      const { st = {} } = await chrome.storage.local.get('st');
      st.aba = { em: 0, ouvido: false, ws: false, precisaF5: true };
      await chrome.storage.local.set({ st });
      await enviar(await lerCfg(), ['🔄 A extensão foi instalada/atualizada. <b>Recarregue a aba do jogo (F5)</b> para o aviso do Papagaio e os dados da aba funcionarem.']);
    }
  } catch { /* ignora */ }
});
chrome.runtime.onStartup.addListener(iniciar);
function iniciar() {
  chrome.alarms.create('tick', { periodInMinutes: 1, delayInMinutes: 0.1 });
  verificarAtualizacao(true).catch(() => {});
}

// ---------- versão nova no GitHub ----------
// Lê o manifest.json do repositório no máximo a cada 6 h. Se houver versão mais nova: selo no ícone,
// faixa no popup/painel e um aviso no Telegram (uma vez por versão).
const ATUALIZACAO_A_CADA_MS = 6 * 3600e3;
async function verificarAtualizacao(forcar = false) {
  const atual = chrome.runtime.getManifest().version;
  const { atualizacao: atu = {} } = await chrome.storage.local.get('atualizacao');
  if (forcar || !atu.checadoEm || Date.now() - atu.checadoEm > ATUALIZACAO_A_CADA_MS) {
    atu.checadoEm = Date.now();
    try {
      const r = await fetch(SP.REPO_MANIFEST + '?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) atu.ultima = (await r.json()).version || atu.ultima;
    } catch { /* sem internet: tenta depois */ }
  }
  const temNova = atu.ultima && SP.compararVersao(atu.ultima, atual) > 0;
  try {
    await chrome.action.setBadgeText({ text: temNova ? 'NEW' : '' });
    if (temNova) await chrome.action.setBadgeBackgroundColor({ color: '#c8901c' });
    await chrome.action.setTitle({ title: temNova ? `Ajudante do Sal & Pólvora — versão ${atu.ultima} disponível` : 'Ajudante do Sal & Pólvora' });
  } catch { /* ignora */ }
  if (temNova && atu.avisadaTelegram !== atu.ultima) {
    atu.avisadaTelegram = atu.ultima;
    await enviar(await lerCfg(), [`🆕 <b>Versão ${SP.esc(atu.ultima)} do Ajudante disponível</b> (você tem a ${SP.esc(atual)}).\n` +
      `<a href="${SP.REPO_ZIP}">Baixar</a> · <a href="${SP.REPO_COMO_ATUALIZAR}">como atualizar</a>`]);
  }
  await chrome.storage.local.set({ atualizacao: atu });
}
chrome.alarms.onAlarm.addListener(a => {
  if (a.name !== 'tick') return;
  serial(() => tick('alarme')).catch(() => {});
  serial(() => verificarFantasma()).catch(() => {});
  serial(() => vigiarBoss()).catch(() => {});
  serial(() => vigiarExpedicao()).catch(() => {});
  verificarAtualizacao().catch(() => {});
});

// ---------- Expedições ----------
// O jogo só guarda o estado em /expedicoes/hub (leitura). Uma expedição passa por: em_curso (até o objetivo),
// votacao (voltar ou estender), talvez estendida, e no fim vira o relatório pendente (concluida ou falhou).
// Como os prazos vêm na resposta, só lê de novo quando um deles vence; na fila lê mais, porque são 15 min para aceitar.
const EXPED_PARADO_MS = 30 * 60e3, EXPED_ANDANDO_MS = 15 * 60e3, EXPED_LOGO_MS = 2 * 60e3;
async function vigiarExpedicao() {
  const A = (await lerCfg()).avisos;
  if (!A.expedicao && !A.expedicaoVoto) return;
  const { st = {} } = await chrome.storage.local.get('st');
  const x = st.exped || {}, agora = Date.now();
  if (agora < (x.proximaMs || 0)) return;
  let hub;
  try { hub = await getApi('/expedicoes/hub'); } catch (e) {
    st.exped = { ...x, lidoEm: x.lidoEm || 0, proximaMs: agora + (e.status === 401 || e.status === 403 ? SEM_SESSAO_ESPERA_MS / 3 : 5 * 60e3) };
    await chrome.storage.local.set({ st });
    return;
  }
  await lerExpedicoes(hub);
}
async function lerExpedicoes(hub) {
  if (!hub || !hub.agoraMs) return;
  const cfg = await lerCfg(), A = cfg.avisos;
  const { st = {} } = await chrome.storage.local.get('st');
  const x = st.exped || {}, agora = Date.now(), msgs = [];
  const desvio = agora - hub.agoraMs;   // relógio do PC x do servidor
  const nome = t => { const n = (hub.tiers || []).find(z => z.tier === t)?.nome; return n ? `${n} (Tier ${t})` : `Expedição Tier ${t}`; };
  const a = hub.expedicaoAtiva, r = hub.relatorioPendente, f = hub.fila;
  const prazo = a ? { votacao: a.votacaoAteMs, estendida: a.terminaEmMs }[a.estado] ?? a.objetivoEmMs : null;
  const prazoMs = prazo ? prazo + desvio : null;

  if (r?.id && x.avisouFim !== r.id) {
    x.avisouFim = r.id;
    if (A.expedicao) msgs.push(r.estado === 'falhou'
      ? `🧭❌ <b>Expedição falhou:</b> ${SP.esc(nome(r.tier))}. Confirme o relatório e conserte o navio secundário.`
      : `🧭✅ <b>Expedição terminou:</b> ${SP.esc(nome(r.tier))}. Vá ao Arquipélago resgatar o espólio.`);
  }
  if (a?.estado === 'votacao' && x.avisouVoto !== a.id) {
    x.avisouVoto = a.id;
    if (A.expedicaoVoto) msgs.push(`🧭🗳️ <b>${SP.esc(nome(a.tier))}</b> chegou ao objetivo. Vote: voltar com o espólio ou estender` +
      (prazoMs ? ` (até ${SP.fmtQuando(prazoMs)}, faltam ${SP.fmtDur(prazoMs - agora)})` : '') + '.');
  }
  const c = f?.estado === 'confirmando' ? f.confirmacao : null;
  if (c?.id && !c.euAceitei && x.avisouGrupo !== c.id) {
    x.avisouGrupo = c.id;
    if (A.expedicaoVoto) msgs.push(`🧭⏳ <b>Grupo completo</b> para ${SP.esc(nome(c.tier || f.tier))}! Você tem até 15 min para aceitar no jogo.`);
  }

  x.lidoEm = agora;
  x.ativa = a ? { id: a.id, nome: nome(a.tier), estado: a.estado, prazoMs } : null;
  x.relatorio = r ? { id: r.id, nome: nome(r.tier), estado: r.estado } : null;
  x.fila = f ? { tier: f.tier, estado: f.estado } : null;
  // próxima leitura: na fila, logo; com prazo, quando ele vencer (e a cada 15 min, porque a votação pode fechar antes)
  x.proximaMs = f ? agora + EXPED_LOGO_MS : !a ? agora + EXPED_PARADO_MS
    : prazoMs > agora ? Math.min(prazoMs + 15e3, agora + EXPED_ANDANDO_MS) : agora + EXPED_LOGO_MS;
  st.exped = x;
  await chrome.storage.local.set({ st });
  if (msgs.length) await enviar(cfg, msgs);
}

// ---------- Ilha do Fantasma ----------
// Emerge às 0h e às 12h (hora do aparelho) e fica 30 min no mapa. Não precisa do jogo: só confere o relógio
// a cada minuto. Um aviso X min antes e outro quando emerge; se o PC acordar no meio da janela, avisa uma vez.
const FANTASMA_HORAS = [0, 12], FANTASMA_DURA_MS = 30 * 60e3;
function janelasDoFantasma(agora) {
  const r = [];
  for (const dd of [-1, 0, 1]) for (const h of FANTASMA_HORAS) {
    const d = new Date(agora); d.setDate(d.getDate() + dd); d.setHours(h, 0, 0, 0); r.push(d.getTime());
  }
  return r.sort((a, b) => a - b);
}
async function verificarFantasma(agora = Date.now()) {
  const cfg = await lerCfg(), A = cfg.avisos;
  if (!A.fantasma) return;
  const { st = {} } = await chrome.storage.local.get('st');
  const av = st.fantasma || {};
  const msgs = [];
  for (const ini of janelasDoFantasma(agora)) {
    const fim = ini + FANTASMA_DURA_MS, antes = ini - (A.fantasmaMin || 0) * 60e3;
    if (A.fantasmaMin > 0 && agora >= antes && agora < ini && av.antes !== ini) {
      av.antes = ini;
      msgs.push(`👻 <b>Ilha do Fantasma</b> emerge às <b>${SP.fmtHora(ini)}</b> (em ${SP.fmtDur(ini - agora)}) e fica 30 min. Ofertas raras no Balcão do Capitão Ossada.`);
    }
    if (agora >= ini && agora < fim && av.abriu !== ini) {
      av.abriu = ini; av.antes = ini;
      msgs.push(`👻 <b>A Ilha do Fantasma emergiu!</b> Fica até as <b>${SP.fmtHora(fim)}</b> (${SP.fmtDur(fim - agora)}). A travessia leva 10 s.`);
    }
  }
  if (!msgs.length) return;
  st.fantasma = av;
  await chrome.storage.local.set({ st });
  await enviar(cfg, msgs);
}

chrome.runtime.onMessage.addListener((msg, _sender, responder) => {
  (async () => {
    if (msg.tipo === 'snapshot') {
      await serial(() => processar(msg.dados, 'aba'));
      responder({ ok: true });
    } else if (msg.tipo === 'papagaioBoss') {
      await serial(() => avisoDoPapagaio(msg));
      responder({ ok: true });
    } else if (msg.tipo === 'farmIniciar' || msg.tipo === 'farmEncerrar') {
      await serial(() => msg.tipo === 'farmIniciar' ? farmIniciar() : farmEncerrar());
      responder({ ok: true });
    } else if (msg.tipo === 'abaStatus') {
      await serial(async () => {
        const { st = {} } = await chrome.storage.local.get('st');
        st.aba = { em: Date.now(), ouvido: !!msg.ouvido, ws: !!msg.ws, precisaF5: false };
        await chrome.storage.local.set({ st });
      });
      responder({ ok: true });
    } else if (msg.tipo === 'bossDoJogo') {
      await serial(() => bossDaAba(msg.rodada));
      responder({ ok: true });
    } else if (msg.tipo === 'expedicoesDoJogo') {
      await serial(() => lerExpedicoes(msg.dados));
      responder({ ok: true });
    } else if (msg.tipo === 'papagaioAchado') {
      await serial(() => achadoDoPapagaio(msg));
      responder({ ok: true });
    } else if (msg.tipo === 'resumoAgora') {
      // prévia: manda o resumo de agora sem zerar a contagem do dia
      const { st = {}, snapshot } = await chrome.storage.local.get(['st', 'snapshot']);
      if (!st.resumo || !snapshot?.dados) return responder({ ok: false, erro: 'Ainda sem dados: abra o jogo e espere uma leitura.' });
      const txt = await textoDoResumo(st.resumo, snapshot.dados, await nomes(), Date.now(), true);
      responder(await SP.telegram(await lerCfg(), txt));
    } else if (msg.tipo === 'atualizarAgora') {
      await serial(() => tick('manual', true));
      responder({ ok: true });
    } else if (msg.tipo === 'testarTelegram') {
      const cfg = await lerCfg();
      responder(await SP.telegram(cfg, '🧭 <b>Ajudante do Sal &amp; Pólvora</b>\nTudo certo! Os avisos vão chegar aqui.'));
    } else if (msg.tipo === 'reenviarRelatorio') {
      const { viagens = [] } = await chrome.storage.local.get('viagens');
      const v = viagens[msg.indice ?? viagens.length - 1];
      if (!v) return responder({ ok: false, erro: 'Nenhuma viagem registrada ainda' });
      responder(await SP.telegram(await lerCfg(), SP.textoDoRelatorio(v, await nomes())));
    } else {
      responder({ ok: false, erro: 'mensagem desconhecida' });
    }
  })();
  return true;
});

// fila simples para não processar dois snapshots ao mesmo tempo
let corrente = Promise.resolve();
function serial(fn) {
  corrente = corrente.then(fn).catch(e => console.error('[ajudante]', e));
  return corrente;
}

async function lerCfg() {
  const { cfg } = await chrome.storage.local.get('cfg');
  return { ...SP.CFG_PADRAO, ...(cfg || {}), avisos: { ...SP.CFG_PADRAO.avisos, ...(cfg?.avisos || {}) } };
}

let cacheNomes = null;
async function nomes() {
  if (cacheNomes) return cacheNomes;
  const { nomesItens } = await chrome.storage.local.get('nomesItens');
  if (nomesItens && Date.now() - nomesItens.em < 24 * 3600e3) return (cacheNomes = nomesItens.mapa);
  try {
    const mapa = await SP.carregarNomesDaWiki();
    await chrome.storage.local.set({ nomesItens: { em: Date.now(), mapa } });
    return (cacheNomes = mapa);
  } catch {
    return nomesItens?.mapa || {};
  }
}

async function getApi(caminho) {
  const r = await fetch(SP.API + caminho, { credentials: 'include', cache: 'no-store' });
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

async function tick(origem, forcar = false) {
  const { st = {} } = await chrome.storage.local.get('st');
  if (!forcar) {
    const agora = Date.now();
    const ultima = Math.max(st.ultimaLeituraMs || 0, st.ultimaAbaMs || 0);
    if (st.semSessaoDesde && agora - (st.ultimaFalhaMs || 0) < SEM_SESSAO_ESPERA_MS) return;
    const prox = st.proximoEventoMs || 0;
    const algoMarcado = prox > ultima && prox <= agora + 20000; // algo marcado acabou de vencer
    if (agora - ultima < LEITURA_A_CADA_MS && !algoMarcado) return;
  }
  try {
    const dados = await getApi('/eu/navio');
    await processar(dados, origem);
  } catch (e) {
    await registrarFalha(e);
  }
}

async function registrarFalha(e) {
  const { st = {} } = await chrome.storage.local.get('st');
  const semSessao = e.status === 401 || e.status === 403;
  st.status = { ok: false, msg: semSessao ? 'Sessão do jogo expirou — abra o jogo e entre de novo.' : 'Falha ao ler o jogo: ' + e.message, em: Date.now() };
  st.ultimaFalhaMs = Date.now();
  if (semSessao) st.semSessaoDesde = st.semSessaoDesde || Date.now();
  const cfg = await lerCfg();
  if (semSessao && cfg.avisos.sessao && !st.avisouSessao) {
    st.avisouSessao = true;
    await enviar(cfg, ['🔒 A sessão do Sal &amp; Pólvora caiu. Abra o jogo e entre de novo para os avisos continuarem.']);
  }
  await chrome.storage.local.set({ st });
}

async function processar(n, origem) {
  if (!n || !n.navio) return;
  const cfg = await lerCfg();
  const A = cfg.avisos;
  const { st = {} } = await chrome.storage.local.get('st');
  const agora = n.agoraMs || Date.now();
  if (st.agoraAnterior && agora <= st.agoraAnterior) return; // snapshot velho/duplicado
  const primeiraVez = !st.agoraAnterior;
  const antes = primeiraVez ? agora : Math.max(st.agoraAnterior, agora - MAX_ATRASO_MS);
  const cruzou = t => !!t && t > antes && t <= agora;
  const nm = await nomes();
  const msgs = [];

  // ---------- eventos globais e Chamada (a cada 30 min; falhou = espera os mesmos 30 min) ----------
  if (!st.eventosEm || Date.now() - st.eventosEm > EVENTOS_A_CADA_MS) {
    st.eventosEm = Date.now();
    // Serpente/Kraken vêm de /eu/eventos; a Corrida das Correntes vem de /eu/corrida.
    // Se uma das leituras falhar, mantém a lista anterior daquele tipo.
    const anteriores = st.eventos || [];
    let bosses = anteriores.filter(e => e.tipo !== 'corrida');
    let corridas = anteriores.filter(e => e.tipo === 'corrida');
    try {
      const ev = await getApi('/eu/eventos');
      bosses = (ev.proximos || []).map(e => ({ tipo: 'boss', id: e.id, nome: e.boss?.nome || e.boss?.id || 'Evento', inicioMs: e.inicioMs, fimMs: e.fimMs, euInscrito: !!e.euInscrito, total: e.total }));
    } catch { /* tenta de novo daqui a 30 min */ }
    try {
      const co = await getApi('/eu/corrida');
      corridas = (co.proximos || []).map(e => ({ tipo: 'corrida', id: e.id, nome: 'Corrida das Correntes', inicioMs: e.inicioMs, fimMs: e.fimMs, euInscrito: !!e.euInscrito, total: e.total ?? e.inscritos }));
    } catch { /* idem */ }
    st.eventos = [...bosses, ...corridas];
    try {
      const ch = await getApi('/eu/chamada');
      st.chamada = { pegouHoje: !!ch.pegouHoje, proximoDiaMs: ch.proximoDiaMs, dia: ch.diaDoCiclo, liberado: ch.liberado !== false };
    } catch { /* idem */ }
  }

  if (!primeiraVez) {
    // ---------- viagem ----------
    const v = n.viagem;
    if (v && v.fase === 'voltando' && A.voltando && st.voltandoAvisado !== v.partidaMs) {
      st.voltandoAvisado = v.partidaMs;
      const chega = v.chegadaMs ? ` — chega às <b>${SP.fmtHora(v.chegadaMs)}</b> (em ${SP.fmtDur(v.chegadaMs - agora)})` : '';
      msgs.push(`⛵ Barco voltando de ${SP.esc(SP.nomeZona(v.zona))}${chega}`);
    }
    if (v && v.bau && A.bauPct > 0 && st.bauAvisado !== v.partidaMs) {
      const pct = Math.max(v.bau.slotsMax ? 100 * v.bau.slots / v.bau.slotsMax : 0, v.bau.pesoMax > 0 ? 100 * v.bau.peso / v.bau.pesoMax : 0);
      if (pct >= A.bauPct) { st.bauAvisado = v.partidaMs; msgs.push(`📦 Baú do navio em ${Math.round(pct)}% (${v.bau.slots}/${v.bau.slotsMax} lugares, ${SP.fmtN(v.bau.peso)}/${SP.fmtN(v.bau.pesoMax)} peso)`); }
    }
    if (v && v.cascoMax && A.cascoPct > 0 && st.cascoAvisado !== v.partidaMs) {
      const pct = 100 * v.casco / v.cascoMax;
      if (pct <= A.cascoPct) { st.cascoAvisado = v.partidaMs; msgs.push(`🛟 Casco baixo: ${SP.fmtN(v.casco)}/${SP.fmtN(v.cascoMax)} (${Math.round(pct)}%)`); }
    }

    verificarDrops(st, n, A, nm, msgs, true);

    farmContarMapas(st, n);   // antes da chegada, para o relatório já sair com a contagem certa

    // chegada: a "ultima" viagem mudou
    const u = n.ultima;
    if (u && u.partidaMs && u.partidaMs !== st.ultimaPartida) {
      const resumo = SP.resumoDaViagem(u, { modo: st.modoPorPartida?.[u.partidaMs] });
      const linhaFarm = farmContarViagem(st, resumo);
      const { viagens = [] } = await chrome.storage.local.get('viagens');
      if (!viagens.some(x => x.partidaMs === resumo.partidaMs)) {
        viagens.push(resumo);
        while (viagens.length > 500) viagens.shift();
        await chrome.storage.local.set({ viagens });
      }
      // viagens curtas (entra-e-sai farmando relíquia): só manda se veio relíquia ou item novo;
      // as outras são somadas e aparecem numa linha no próximo relatório enviado
      const dur = (resumo.chegadaMs || 0) - (resumo.partidaMs || 0);
      const curta = A.relatorioMinMin > 0 && dur > 0 && dur < A.relatorioMinMin * 60000;
      const importante = (Array.isArray(resumo.reliquias) && resumo.reliquias.length > 0) || (resumo.novas || []).length > 0;
      if (A.chegou && curta && !importante) {
        const c = st.curtas || { n: 0, xp: 0, ouro: 0, itens: 0 };
        c.n++; c.xp += resumo.xp || 0; c.ouro += resumo.ouroEventos || 0;
        c.itens += Object.values(resumo.coletado || {}).reduce((a, b) => a + (Number(b) || 0), 0);
        st.curtas = c;
      } else if (A.chegou) {
        let txt = SP.textoDoRelatorio(resumo, nm);
        if (linhaFarm) txt += '\n' + linhaFarm;
        const c = st.curtas;
        if (c?.n) txt += `\n➕ Antes desta: ${c.n} viagem(ns) curta(s) sem relíquia · XP +${SP.fmtN(c.xp)} · ouro +${SP.fmtN(c.ouro)} · ${SP.fmtN(c.itens)} item(ns)`;
        st.curtas = null;
        msgs.push(txt);
      }
    }

    // ---------- PvP ----------
    const enc = n.ultimoEncontro;
    if (enc && enc.id && enc.id !== st.ultimoEncontroId && A.pvp) {
      const icone = enc.desfecho === 'vitoria' ? '🏆' : enc.desfecho === 'derrota' ? '💀' : '⚔️';
      msgs.push(`${icone} Encontro PvP com <b>${SP.esc(enc.capitao || '?')}</b>${enc.navio ? ' (' + SP.esc(enc.navio) + ')' : ''}: ${SP.esc(enc.desfecho || '?')}${enc.risco ? ' · risco ' + SP.esc(enc.risco) : ''}`);
    }
    if (A.escudo && cruzou(n.escudoAteMs)) msgs.push('🛡️ Seu escudo PvP acabou.');

    // ---------- ofícios ----------
    for (const p of n.profissoes || []) {
      const fila = p.fila || [];
      const prontas = fila.filter(e => cruzou(e.termina));
      const nomeProf = SP.NOMES_PROFISSAO[p.profissao] || SP.bonito(p.profissao);
      if (A.oficios) {
        for (const e of prontas) {
          const prod = SP.nomeItem(SP.produtoDaEncomenda(n, p.profissao, e), nm);
          msgs.push(`🔨 <b>${SP.esc(nomeProf)}</b>: ${SP.esc(prod)}${e.quantidade ? ' ×' + e.quantidade : ''} pronto — passe na bancada para recolher.`);
        }
      }
      if (A.filaVazia && prontas.length && fila.every(e => e.termina <= agora)) {
        msgs.push(`📭 A fila de <b>${SP.esc(nomeProf)}</b> acabou — hora de encomendar mais.`);
      }
    }

    // ---------- obras e produção ----------
    for (const [id, pr] of Object.entries(n.porto?.predios || {})) {
      const nome = SP.NOMES_PREDIO[id] || SP.bonito(id);
      if (cruzou(pr.obraFimMs)) anotarObra(st, `${nome} ${(pr.nivel || 0) + 1}`);
      if (A.obras && cruzou(pr.obraFimMs)) msgs.push(`🏗️ Obra pronta: <b>${SP.esc(nome)}</b> nível ${(pr.nivel || 0) + 1}.`);
      if (A.producaoHoras > 0 && SP.PREDIOS_PRODUCAO.includes(id) && cruzou((pr.coletadoMs || 0) + A.producaoHoras * 3600e3)) {
        msgs.push(`🧺 ${SP.esc(nome)}: ${A.producaoHoras} h desde a última coleta — passe para coletar.`);
      }
    }

    // ---------- pratos ----------
    if (A.pratos) {
      for (const pt of n.navio?.pratos || []) {
        if (cruzou(pt.expiraEm)) msgs.push(`🍲 O prato de ${SP.esc(SP.nomeItem(pt.peixe, nm))} (${SP.esc(pt.efeito)}) acabou.`);
      }
    }

    // ---------- armazém quase cheio ----------
    const arm = n.armazem;
    if (A.armazemPct > 0 && arm?.slotsMax) {
      const pct = 100 * arm.slots / arm.slotsMax;
      // tipos de item no baú do navio que ainda não existem no armazém = lugares novos que a carga vai ocupar
      const novos = Object.keys(n.viagem?.bau?.itens || {}).filter(id => !(arm.itens || {})[id]).length;
      if (pct >= A.armazemPct && !st.armazemAvisado) {
        st.armazemAvisado = true;
        msgs.push(`🏚️ Armazém em <b>${Math.round(pct)}%</b> (${arm.slots}/${arm.slotsMax} lugares). Venda ou use itens antes que a carga deixe de caber.`);
      } else if (pct < A.armazemPct - 3) st.armazemAvisado = false;
      if (novos && arm.slots + novos > arm.slotsMax && st.cargaNaoCabeAvisada !== n.viagem?.partidaMs) {
        st.cargaNaoCabeAvisada = n.viagem?.partidaMs;
        msgs.push(`⚠️ A carga do navio traz ${novos} tipo(s) de item novo(s), mas só restam ${arm.slotsMax - arm.slots} lugar(es) no armazém — parte não vai caber.`);
      }
    }

    // ---------- Chamada do dia ----------
    const ch = st.chamada;
    if (A.chamada && ch && ch.liberado && !ch.pegouHoje && new Date(agora).getHours() >= A.chamadaHora && st.chamadaAvisada !== ch.proximoDiaMs) {
      st.chamadaAvisada = ch.proximoDiaMs;
      msgs.push(`📅 Você ainda não pegou a <b>Chamada do dia</b> (dia ${ch.dia}). Ela vira às ${SP.fmtHora(ch.proximoDiaMs)}.`);
    }

    // ---------- Boss Global (Galeão Fantasma / Leviatã Abissal) ----------
    if (A.bossGlobal) await verificarBoss(st, agora, msgs);

    // ---------- eventos com hora marcada ----------
    if (A.eventos) {
      for (const e of st.eventos || []) {
        const aviso = e.inicioMs - A.eventosMin * 60000;
        if (cruzou(aviso) && agora < e.inicioMs) {
          msgs.push(`${e.tipo === 'corrida' ? '⛵🏁' : '🐉'} <b>${SP.esc(e.nome)}</b> começa às ${SP.fmtHora(e.inicioMs)} (em ${SP.fmtDur(e.inicioMs - agora)})` +
            (e.euInscrito ? ' — você está inscrito.' : ' — você <b>ainda não se inscreveu</b>.'));
        }
      }
    }
  }

  // ---------- ao vivo: começo da viagem atual e amostras para o ritmo (aba Ao vivo do painel) ----------
  const va = n.viagem;
  if (va?.partidaMs && Number.isFinite(n.navio?.xp)) {
    if (st.vivo?.partidaMs !== va.partidaMs) {
      // se a extensão só viu a viagem depois de uns minutos, o XP "da viagem" conta a partir daqui
      st.vivo = { partidaMs: va.partidaMs, xp0: n.navio.xp, desdeMs: agora, parcial: agora - va.partidaMs > 6 * 60e3, amostras: [] };
    }
    const am = st.vivo.amostras || (st.vivo.amostras = []);
    const ult = am[am.length - 1];
    if (!ult || agora - ult.em >= 15000) am.push({ em: agora, xp: n.navio.xp, ouro: va.ouroEventos || 0 });
    while (am.length > 2 && agora - am[0].em > 30 * 60e3) am.shift();
  } else if (!va) st.vivo = null;

  // ---------- guarda o estado ----------
  if (primeiraVez) verificarDrops(st, n, A, nm, msgs, false); // só marca o que já estava no baú
  if (n.navio?.nome) st.meuNome = n.navio.nome;
  st.agoraAnterior = agora;
  st.ultimaPartida = n.ultima?.partidaMs ?? st.ultimaPartida;
  st.ultimoEncontroId = n.ultimoEncontro?.id ?? st.ultimoEncontroId;
  if (n.viagem?.partidaMs && n.viagem.modo) {
    st.modoPorPartida = Object.fromEntries(Object.entries({ ...(st.modoPorPartida || {}), [n.viagem.partidaMs]: n.viagem.modo }).slice(-20));
  }
  if (origem === 'aba') st.ultimaAbaMs = Date.now(); else st.ultimaLeituraMs = Date.now();
  st.semSessaoDesde = 0;
  st.proximoEventoMs = proximoEvento(n, st, A, agora);
  st.status = { ok: true, msg: 'Conectado', em: Date.now(), origem };
  st.avisouSessao = false;
  const resumo = await resumoDoDia(st, n, A, nm);
  await chrome.storage.local.set({ st, snapshot: { em: Date.now(), dados: n } });

  if (msgs.length) await enviar(cfg, msgs);
  if (resumo) await enviar(cfg, [resumo]);
}

// ---------- Resumo do dia ----------
// Uma janela vai de um resumo ao outro (às resumoHora). Guarda o nível e o XP total no começo da janela
// e as obras que terminaram; as viagens vêm do histórico. Se o PC estava desligado na hora, manda quando voltar.
function proximaHoraDoResumo(depoisDe, hora) {
  const d = new Date(depoisDe);
  d.setHours(Math.min(23, Math.max(0, hora | 0)), 0, 0, 0);
  if (d.getTime() <= depoisDe) d.setDate(d.getDate() + 1);
  return d.getTime();
}
function novaJanela(n, desdeMs, hora) {
  return { desdeMs, venceMs: proximaHoraDoResumo(desdeMs, hora), nivel: n.navio?.nivel, xp: n.navio?.xp,
    casco: n.navio?.nivelDoCasco?.nivel, ouro: n.navio?.ouro, obras: [] };
}
function anotarObra(st, txt) {
  if (st.resumo) st.resumo.obras = [...(st.resumo.obras || []), txt].slice(-30);
}
async function resumoDoDia(st, n, A, nm) {
  const agora = Date.now();
  if (!n.navio) return null;
  if (!st.resumo || st.resumo.hora !== A.resumoHora) {
    const desde = st.resumo?.desdeMs || agora;
    st.resumo = { ...novaJanela(n, desde, A.resumoHora), ...(st.resumo ? { nivel: st.resumo.nivel, xp: st.resumo.xp, casco: st.resumo.casco, ouro: st.resumo.ouro ?? n.navio?.ouro, obras: st.resumo.obras } : {}), hora: A.resumoHora };
    return null;
  }
  if (st.resumo.ouro == null && Number.isFinite(n.navio.ouro)) st.resumo.ouro = n.navio.ouro;   // janela aberta antes da v0.7
  if (agora < st.resumo.venceMs) return null;
  const txt = A.resumoDia ? await textoDoResumo(st.resumo, n, nm, agora, false) : null;
  st.resumo = { ...novaJanela(n, agora, A.resumoHora), hora: A.resumoHora };
  return txt;
}
function xpPorHora(viagens) {
  const ms = viagens.reduce((a, v) => a + Math.max(0, (v.chegadaMs || 0) - (v.partidaMs || 0)), 0);
  return ms > 0 ? viagens.reduce((a, v) => a + (v.xp || 0), 0) / (ms / 3600e3) : 0;
}
// "faltam X de XP para o nível N+1 · ~T de mar no seu ritmo"
function linhaProximoNivel(nav, porHora) {
  if (!nav?.xpDoNivel) return '';
  const falta = Math.max(0, nav.xpDoNivel - (nav.xpNoNivel || 0));
  const pct = Math.floor(100 * (nav.xpNoNivel || 0) / nav.xpDoNivel);
  return `🎯 Nível ${nav.nivel + 1}: faltam <b>${SP.fmtN(falta)}</b> de XP (${pct}% feito)` +
    (porHora > 0 ? ` · ~<b>${SP.fmtDur(falta / porHora * 3600e3)}</b> de mar no ritmo de ${SP.fmtN(porHora)}/h` : '');
}
async function textoDoResumo(R, n, nm, agora, previa) {
  const { viagens = [] } = await chrome.storage.local.get('viagens');
  const vs = viagens.filter(v => v.chegadaMs > R.desdeMs && v.chegadaMs <= agora);
  const nav = n.navio || {};
  // dia parado (sem viagem, sem XP, sem obra): não manda nada, a não ser na prévia
  if (!previa && !vs.length && !R.obras?.length && !(nav.xp > R.xp)) return null;
  const L = [];
  const dia = new Date(agora).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  L.push(`📅 <b>${previa ? 'Resumo até agora' : 'Resumo do dia'} — ${dia}</b> <i>(desde ${SP.fmtQuando(R.desdeMs)})</i>`);
  // nível
  const ganhouXp = Number.isFinite(R.xp) && Number.isFinite(nav.xp) ? nav.xp - R.xp : vs.reduce((a, v) => a + (v.xp || 0), 0);
  const subiu = (nav.nivel || 0) - (R.nivel || nav.nivel || 0);
  L.push(`⭐ Capitão nível <b>${nav.nivel ?? '?'}</b>${subiu > 0 ? ` (+${subiu} 🎉)` : ''} · XP +${SP.fmtN(ganhouXp)}`);
  const casco = nav.nivelDoCasco;
  if (casco?.nivel) { const sc = casco.nivel - (R.casco || casco.nivel); L.push(`⛵ Navio nível <b>${casco.nivel}</b>${sc > 0 ? ` (+${sc})` : ''}`); }
  const ritmo = xpPorHora(vs) || xpPorHora(viagens.filter(v => v.chegadaMs > agora - 7 * 86400e3));
  const prox = linhaProximoNivel(nav, ritmo);
  if (prox) L.push(prox);
  // viagens
  L.push('');
  const fmtH = ms => SP.fmtDur(ms);
  const ouroDa = v => (v.ouroEventos || 0) + (v.ouroPeixes || 0) + (v.ouroMercante || 0);
  if (vs.length) {
    const ms = vs.reduce((a, v) => a + Math.max(0, v.chegadaMs - v.partidaMs), 0);
    L.push(`⛵ <b>${vs.length}</b> viagem(ns) · <b>${fmtH(ms)}</b> no mar`);
    // caça e pesca separados: viagens, horas, XP e ouro de cada modo
    for (const modo of ['caca', 'pesca']) {
      const g = vs.filter(v => SP.modoDaViagem(v) === modo);
      if (!g.length) continue;
      const gms = g.reduce((a, v) => a + Math.max(0, v.chegadaMs - v.partidaMs), 0);
      const gxp = g.reduce((a, v) => a + (v.xp || 0), 0);
      L.push(`${SP.NOME_MODO[modo]}: ${g.length} viagem(ns) · ${fmtH(gms)} · XP +${SP.fmtN(gxp)} (${SP.fmtN(xpPorHora(g))}/h) · 💰 +${SP.fmtN(g.reduce((a, v) => a + ouroDa(v), 0))}`);
    }
    // ouro: o que as viagens renderam e o saldo (o saldo inclui o que você gastou e vendeu no dia)
    const ev = vs.reduce((a, v) => a + (v.ouroEventos || 0), 0), px = vs.reduce((a, v) => a + (v.ouroPeixes || 0), 0), mc = vs.reduce((a, v) => a + (v.ouroMercante || 0), 0);
    const partes = [`eventos ${SP.fmtN(ev)}`, px ? `peixes ${SP.fmtN(px)}` : '', mc ? `mercante ${SP.fmtN(mc)}` : ''].filter(Boolean);
    L.push(`💰 Ouro das viagens: <b>+${SP.fmtN(ev + px + mc)}</b> (${partes.join(' · ')})`);
    const melhor = vs.filter(v => v.chegadaMs - v.partidaMs > 10 * 60e3).sort((a, b) => xpPorHora([b]) - xpPorHora([a]))[0];
    if (melhor) L.push(`🏅 Melhor viagem: ${SP.esc(SP.nomeZona(melhor.zona))} (${SP.NOME_MODO[SP.modoDaViagem(melhor)]}) · ${SP.fmtN(xpPorHora([melhor]))} XP/h`);
    // drops
    const soma = {};
    for (const v of vs) for (const [id, q] of Object.entries(v.coletado || {})) soma[id] = (soma[id] || 0) + (Number(q) || 0);
    const lista = pre => Object.entries(soma).filter(([id]) => id.startsWith(pre)).map(([id, q]) => `${SP.esc(SP.nomeItem(id, nm).replace(/^(Planta|Peça): /, ''))}${q > 1 ? ' ×' + q : ''}`);
    const rels = vs.flatMap(v => Array.isArray(v.reliquias) ? v.reliquias : []).map(r => SP.esc(SP.nomeItem(typeof r === 'string' ? r : (r?.id || r?.item || '?'), nm)));
    const plantas = lista('planta:'), pecas = lista('peca:');
    if (plantas.length) L.push(`🌱 Plantas: ${plantas.join(', ')}`);
    if (pecas.length) L.push(`⚙️ Peças: ${pecas.join(', ')}`);
    if (rels.length) L.push(`🏺 Relíquias: ${rels.join(', ')}`);
    // tudo que veio, do que mais veio para o que menos veio (o Telegram aceita ~4.000 letras por mensagem)
    const tudo = Object.entries(soma).filter(([id, q]) => q > 0 && !/^(planta|peca):/.test(id)).sort((a, b) => b[1] - a[1]);
    if (tudo.length) {
      const un = tudo.reduce((a, [, q]) => a + q, 0);
      L.push('');
      L.push(`📦 <b>Tudo que veio</b> (${tudo.length} tipo(s), ${SP.fmtN(un)} unidade(s)):`);
      const MAX = 60;
      for (const [id, q] of tudo.slice(0, MAX)) L.push(`• ${SP.esc(SP.nomeItem(id, nm))} ×${SP.fmtN(q)}`);
      if (tudo.length > MAX) L.push(`… e mais ${tudo.length - MAX} tipo(s)`);
    }
  } else L.push('⛵ Nenhuma viagem terminou neste período.');
  if (R.obras?.length) L.push(`🏗️ Obras prontas: ${R.obras.map(SP.esc).join(', ')}`);
  if (Number.isFinite(R.ouro) && Number.isFinite(nav.ouro)) {
    const d = nav.ouro - R.ouro;
    L.push(`🏦 Ouro no bolso: ${SP.fmtN(R.ouro)} → <b>${SP.fmtN(nav.ouro)}</b> (${d >= 0 ? '+' : ''}${SP.fmtN(d)}, já com o que você gastou)`);
  }
  return L.join('\n');
}

// ---------- Seus drops: planta, peça e relíquia ----------
// Olha o baú do navio a cada leitura (avisa ainda no mar) e, na volta, o que veio na viagem.
// Guarda por viagem quanto de cada item já foi avisado, para não repetir.
const tipoDrop = id => /^planta:/.test(id) ? 'planta' : /^peca:/.test(id) ? 'peca' : null;
function verificarDrops(st, n, A, nm, msgs, avisar) {
  st.drops = st.drops || {};
  const novos = [];
  const olhar = (viagem, itens, reliquias, ehVolta) => {
    if (!viagem?.partidaMs) return;
    const k = String(viagem.partidaMs);
    const vistos = st.drops[k] || (st.drops[k] = {});
    const rar = SP.raridadesDoDiario(viagem.diario);
    for (const [id, q] of Object.entries(itens || {})) {
      const t = tipoDrop(id);
      const qtd = Number(q) || 0;
      if (t && qtd > (vistos[id] || 0)) { novos.push({ id, t, q: qtd - (vistos[id] || 0), rar: rar[id], zona: viagem.zona, ehVolta }); vistos[id] = qtd; }
    }
    const conta = {};
    // Só a lista de relíquias que vem na volta (ultima.reliquias). Em viagem.reliquias o jogo manda
    // outra coisa: o bônus somado das relíquias que você já tem (xp, ouro, alcance...). Não é drop.
    if (ehVolta && Array.isArray(reliquias)) {
      for (const r of reliquias) { const id = typeof r === 'string' ? r : (r?.id || r?.reliquia || r?.item || '?'); conta[id] = (conta[id] || 0) + 1; }
    }
    for (const [id, qtd] of Object.entries(conta)) {
      const kk = 'reliquia|' + id;
      if (qtd > (vistos[kk] || 0)) { novos.push({ id, t: 'reliquia', q: qtd - (vistos[kk] || 0), zona: viagem.zona, ehVolta }); vistos[kk] = qtd; }
    }
  };
  olhar(n.viagem, n.viagem?.bau?.itens, null, false);
  olhar(n.ultima, n.ultima?.coletado, n.ultima?.reliquias, true);
  st.drops = Object.fromEntries(Object.entries(st.drops).slice(-6));
  if (!avisar) return;
  for (const d of novos) {
    const nome = SP.esc(SP.nomeItem(d.id, nm).replace(/^(Planta|Peça): /, ''));
    const qtd = d.q > 1 ? ` ×${d.q}` : '';
    const onde = d.zona ? ` em ${SP.esc(SP.nomeZona(d.zona))}` : '';
    if (d.t === 'planta' && A.minhaPlanta) {
      const lend = d.rar === 'lendario' || d.rar === 'mitico';
      msgs.push(`🌱 <b>Você pegou uma planta${lend ? ' LENDÁRIA' : ''}!</b> ${SP.EMOJI_RARIDADE[d.rar] || ''} ${nome}${qtd}${onde}`.replace('  ', ' '));
    } else if (d.t === 'peca' && A.minhaPeca) {
      msgs.push(`⚙️ <b>Você pegou uma peça!</b> ${nome}${qtd}${onde}`);
    } else if (d.t === 'reliquia' && A.minhaReliquia && !(d.ehVolta && A.chegou)) {
      // na volta a relíquia já sai em destaque no relatório; aqui só se o relatório estiver desligado
      msgs.push(`🏺 <b>Você pegou uma relíquia!</b> ${nome}${qtd}${onde}`);
    }
  }
}

// ---------- Papagaio: achados de outros capitães ----------
// Nomes dos lendários (o anúncio pode trazer o id do modelo em vez do nome)
const NAVIOS_LENDARIOS = { 'kraken-negro': 'O Kraken Negro', 'dama-das-brumas': 'Dama das Brumas', 'galeao-ophir': 'Galeão de Ophir',
  'vento-cortante': 'Vento-Cortante', 'bastiao-abissal': 'Bastião de Ferro Abissal', 'sangue-coral': 'Escuna Sangue & Coral',
  'arrastao-netuno': 'Arrastão Real Netuno', 'tempestade-sul': 'Tempestade do Sul', 'caravela-estrelas': 'Caravela das Estrelas',
  'ira-vulcano': 'Ira de Vulcano' };
function nomeDoNavio(item, nm) {
  const id = String(item || '').replace(/^(navio|planta|modelo):/, '');
  return NAVIOS_LENDARIOS[id] || NAVIOS_LENDARIOS[id.replace(/_/g, '-')] || (/[A-ZÀ-Ú ]/.test(id) ? id : SP.nomeItem(id, nm));
}
async function achadoDoPapagaio(msg) {
  const cfg = await lerCfg();
  const A = cfg.avisos;
  const chaveA = { planta: 'papPlanta', peca: 'papPeca', reliquia: 'papReliquia', navio_forjado: 'papForja' }[msg.tipoAchado];
  if (!chaveA) return;
  const { st = {} } = await chrome.storage.local.get('st');
  st.achadosIds = st.achadosIds || [];
  if (st.achadosIds.includes(msg.id)) return;
  st.achadosIds = [...st.achadosIds, msg.id].slice(-100);
  st.achadosLog = [...(st.achadosLog || []), { em: Date.now(), tipo: msg.tipoAchado, capitao: msg.capitao, item: msg.item }].slice(-10);
  await chrome.storage.local.set({ st });
  if (!A[chaveA]) return;
  // achado seu: o aviso pessoal já cobre (se estiver ligado)
  const meu = st.meuNome && msg.capitao === st.meuNome;
  const pessoal = { planta: 'minhaPlanta', peca: 'minhaPeca', reliquia: 'minhaReliquia' }[msg.tipoAchado];
  if (meu && A[pessoal]) return;
  const nm = await nomes();
  const item = SP.esc(msg.tipoAchado === 'navio_forjado' ? nomeDoNavio(msg.item, nm) : SP.nomeItem(msg.item, nm).replace(/^(Planta|Peça): /, ''));
  const quem = meu ? 'Você' : `<b>${SP.esc(msg.capitao)}</b>`;
  const txt = {
    navio_forjado: `🦜⚓ <b>Papagaio:</b> ${quem} forjou o navio lendário <b>${item}</b>!`,
    planta: `🦜🌱 <b>Papagaio:</b> ${quem} pegou a planta lendária <b>${item}</b>!`,
    peca: `🦜⚙️ <b>Papagaio:</b> ${quem} pegou a peça <b>${item}</b>!`,
    reliquia: `🦜🏺 <b>Papagaio:</b> ${quem} pegou a relíquia <b>${item}</b>!`
  }[msg.tipoAchado];
  await enviar(cfg, [txt]);
}

// Próximo horário conhecido em que algo vai acontecer: o tick lê o jogo logo depois dele,
// em vez de esperar os 5 min. Os horários vêm do relógio do servidor; convertemos para o relógio local.
function proximoEvento(n, st, A, agoraServidor) {
  const desvio = Date.now() - agoraServidor;
  const tempos = [];
  const v = n.viagem;
  if (v?.fase === 'voltando' && v.chegadaMs) tempos.push(v.chegadaMs + 5000);
  for (const p of n.profissoes || []) for (const e of p.fila || []) tempos.push(e.termina);
  for (const pr of Object.values(n.porto?.predios || {})) if (pr.obraFimMs) tempos.push(pr.obraFimMs);
  if (n.escudoAteMs) tempos.push(n.escudoAteMs);
  if (A.eventos) for (const e of st.eventos || []) tempos.push(e.inicioMs - A.eventosMin * 60000);
  const futuros = tempos.filter(t => t > agoraServidor).map(t => t + desvio);
  return futuros.length ? Math.min(...futuros) : 0;
}

// ---------- Modo farm de relíquia ----------
// Conta os Mapas de ilha gastos pelo estoque do armazém (só as baixas: mapa feito na Cartografia não conta)
// e as relíquias de cada viagem, do momento em que você liga até desligar.
const MAPA_ILHA = 'mapa-de-ilha';
const qtdMapas = n => Number(n?.armazem?.itens?.[MAPA_ILHA] ?? n?.armazem?.itens?.mapa_de_ilha ?? NaN);

async function farmIniciar() {
  const { st = {}, snapshot } = await chrome.storage.local.get(['st', 'snapshot']);
  const m = qtdMapas(snapshot?.dados);
  st.farm = { ativo: true, inicioMs: Date.now(), mapasInicio: Number.isFinite(m) ? m : null, mapasUltimo: Number.isFinite(m) ? m : null,
    mapasUsados: 0, viagens: 0, xp: 0, ouro: 0, reliquias: {}, ultimaRelMs: null };
  await chrome.storage.local.set({ st });
  await enviar(await lerCfg(), [`🏺 <b>Modo farm de relíquia ligado.</b>` + (Number.isFinite(m) ? ` Você tem ${SP.fmtN(m)} Mapas de ilha.` : '') +
    '\nViagens curtas sem relíquia ficam em silêncio; aviso quando sair relíquia.']);
}

function textoFarm(f, nm, final) {
  const totalRel = Object.values(f.reliquias).reduce((a, b) => a + b, 0);
  const L = [];
  L.push(`${final ? '🏁 <b>Farm de relíquia encerrado</b>' : '📊 <b>Farm</b>'} · ${SP.fmtDur(Date.now() - f.inicioMs)}`);
  L.push(`🗺️ Mapas usados: <b>${SP.fmtN(f.mapasUsados)}</b>` + (f.mapasUltimo != null ? ` (restam ${SP.fmtN(f.mapasUltimo)})` : '') + ` · ⛵ viagens: ${f.viagens}`);
  L.push(`🏺 Relíquias: <b>${totalRel}</b>` + (totalRel && f.mapasUsados ? ` · 1 a cada ${(f.mapasUsados / totalRel).toFixed(1).replace('.', ',')} mapas` : ''));
  if (final || totalRel) for (const [id, q] of Object.entries(f.reliquias).sort((a, b) => b[1] - a[1])) L.push(`   • ${SP.esc(SP.nomeItem(id, nm))} ×${q}`);
  if (final) L.push(`⭐ XP +${SP.fmtN(f.xp)} · 💰 ouro +${SP.fmtN(f.ouro)}`);
  return L.join('\n');
}

async function farmEncerrar() {
  const { st = {} } = await chrome.storage.local.get('st');
  const f = st.farm;
  if (!f?.ativo) return;
  f.ativo = false; f.fimMs = Date.now();
  st.farmHistorico = [...(st.farmHistorico || []), f].slice(-20);
  st.farm = null;
  await chrome.storage.local.set({ st });
  await enviar(await lerCfg(), [textoFarm(f, await nomes(), true)]);
}

function farmContarMapas(st, n) {
  const f = st.farm;
  if (!f?.ativo) return;
  const m = qtdMapas(n);
  if (!Number.isFinite(m)) return;
  if (f.mapasUltimo != null && m < f.mapasUltimo) f.mapasUsados += f.mapasUltimo - m;
  f.mapasUltimo = m;
}

// devolve a linha de resumo do farm para ir junto do relatório (só quando sai relíquia)
function farmContarViagem(st, resumo) {
  const f = st.farm;
  if (!f?.ativo || !(resumo.chegadaMs > f.inicioMs)) return null;
  f.viagens++; f.xp += resumo.xp || 0; f.ouro += resumo.ouroEventos || 0;
  const rels = (Array.isArray(resumo.reliquias) ? resumo.reliquias : []).map(r => typeof r === 'string' ? r : (r.id || r.reliquia || r.item || '?'));
  for (const id of rels) f.reliquias[id] = (f.reliquias[id] || 0) + 1;
  if (!rels.length) return null;
  f.ultimaRelMs = resumo.chegadaMs;
  return textoFarm(f, cacheNomes || {}, false);
}

// ---------- Boss Global ----------
// Um mesmo boss pode ser avisado por dois caminhos (websocket do Papagaio e /boss-global/atual).
// Para não repetir, o "aviso de chegada" de uma zona vale por 20 min.
const JANELA_BOSS_MS = 20 * 60 * 1000;
function jaAvisouChegada(st, zona, agora) {
  const u = st.ultimoAvisoBoss;
  return !!(u && u.zona === zona && agora - u.em < JANELA_BOSS_MS);
}
function textoChegada(boss, zona, inicioMs, agora, tipo) {
  const quando = inicioMs && inicioMs > agora ? ` às <b>${SP.fmtHora(inicioMs)}</b> (em ${SP.fmtDur(inicioMs - agora)})` : ' em ~5 min';
  if (!tipo && boss) tipo = /leviat/i.test(boss) ? 'pesca' : 'caca';
  const nome = boss || (tipo === 'pesca' ? 'Leviatã Abissal' : tipo === 'caca' ? 'Galeão Fantasma' : 'Boss Global');
  const qual = tipo === 'pesca' ? ' — 🎣 <b>boss de PESCA</b>' : tipo === 'caca' ? ' — ⚔️ <b>boss de CAÇA</b>'
    : '\n❔ O anúncio não disse qual é: Galeão = ⚔️ caça, Leviatã (serpente) = 🎣 pesca. Confirmo assim que ele surgir.';
  return `🦜 <b>Papagaio:</b> ${SP.esc(nome)} vai aparecer em <b>${SP.esc(SP.nomeZona(zona))}</b>${quando}${qual}\n` +
    'Sem PvP na zona · 15 Baús de Mithril sorteados entre quem der dano.';
}

async function verificarBoss(st, agora, msgs, rodadaDaAba) {
  let r = rodadaDaAba;
  if (!r) {
    // a aba do jogo já repassa o boss de graça; só pergunta ao servidor sem dados recentes
    if (st.bossEm && Date.now() - st.bossEm < BOSS_A_CADA_MS - 15000) return;
    st.bossEm = Date.now();
    try { r = (await getApi('/boss-global/atual')).rodada; } catch { return; }
  } else st.bossEm = Date.now();
  if (!r || !r.id) return;
  st.bossLog = [...(st.bossLog || []), { visto: Date.now(), fonte: rodadaDaAba ? 'aba' : 'api', id: r.id, status: r.status, inicioMs: r.inicioMs }].slice(-40);
  st.boss = { id: r.id, nome: r.bossNome, zona: r.zonaId, tipo: r.tipo, inicioMs: r.inicioMs, fimMs: r.fimMs, status: r.status, participantes: r.participantes, meusBaus: r.meusBaus };
  const vistos = st.bossVistos || {};
  const k = String(r.id);
  const primeiraVezVendo = !(k in vistos);
  vistos[k] = vistos[k] || {};
  const modo = r.tipo === 'pesca' ? 'pesca' : 'caça';

  if (r.inicioMs > agora && !vistos[k].chegada && !jaAvisouChegada(st, r.zonaId, agora)) {
    msgs.push(textoChegada(r.bossNome, r.zonaId, r.inicioMs, agora, r.tipo));
    st.ultimoAvisoBoss = { zona: r.zonaId, em: agora };
  }
  if (r.inicioMs > agora) vistos[k].chegada = true;

  if (r.status === 'ativo' && !vistos[k].ativo) {
    vistos[k].ativo = true;
    // A luta costuma durar só uns 5 min (fimMs é o limite máximo, não a hora real do fim).
    // Visto atrasado: diz há quanto tempo começou; quase morto: nem avisa.
    const pct = r.hpMax ? Math.round(100 * (r.hpAtual || 0) / r.hpMax) : null;
    const atraso = r.inicioMs ? agora - r.inicioMs : 0;
    const s = st.bossSurgiu;   // o Papagaio já avisou que surgiu
    if ((pct === null || pct >= 30) && !(s && s.zona === r.zonaId && Math.abs(s.em - r.inicioMs) < 20 * 60e3)) {
      const quando = atraso > 60e3 ? `começou às ${SP.fmtHora(r.inicioMs)} (há ${SP.fmtDur(atraso)})` : 'acabou de surgir';
      const qual = r.tipo === 'pesca' ? '🎣 PESCA' : '⚔️ CAÇA';
      msgs.push(`🏴‍☠️ <b>${qual}</b> · <b>${SP.esc(r.bossNome || 'Boss Global')}</b> em <b>${SP.esc(SP.nomeZona(r.zonaId))}</b> (boss de ${modo}) ${quando}` +
        (pct !== null ? ` · vida ${pct}%` : '') + ` · ${r.participantes || 0} capitão(ães) lutando.`);
    }
  }

  // resultado: só se vimos o boss ativo (evita avisar de rodadas antigas na primeira leitura)
  if ((r.status === 'derrotado' || r.status === 'expirado') && vistos[k].ativo && !vistos[k].fim && !primeiraVezVendo) {
    vistos[k].fim = true;
    if (r.status === 'expirado') msgs.push(`💨 ${SP.esc(r.bossNome || 'O boss')} fugiu de ${SP.esc(SP.nomeZona(r.zonaId))}.`);
    else if (r.meuDano > 0) msgs.push(`🏆 ${SP.esc(r.bossNome || 'Boss')} derrotado! Seu dano: ${SP.fmtN(r.meuDano)} · ${r.meusBaus || 0} Baú(s) de Mithril` + (r.meusBaus && !r.resgatado ? ' — vá ao Armazém/Correio abrir.' : '.'));
    else msgs.push(`⚔️ ${SP.esc(r.bossNome || 'Boss')} foi derrotado em ${SP.esc(SP.nomeZona(r.zonaId))} (você não participou).`);
  }
  // guarda só as últimas 20 rodadas
  st.bossVistos = Object.fromEntries(Object.entries(vistos).slice(-20));
}

// pelo alarme: não espera a leitura do navio (que só sai a cada 5 min)
async function vigiarBoss() {
  const { st = {} } = await chrome.storage.local.get('st');
  if (st.bossEm && Date.now() - st.bossEm < BOSS_A_CADA_MS - 15000) return;
  await bossDaAba(null);
}

async function bossDaAba(rodada) {
  const cfg = await lerCfg();
  if (!cfg.avisos.bossGlobal) return;
  const { st = {} } = await chrome.storage.local.get('st');
  const msgs = [];
  await verificarBoss(st, Date.now(), msgs, rodada);
  await chrome.storage.local.set({ st });
  if (msgs.length) await enviar(cfg, msgs);
}

async function avisoDoPapagaio(msg) {
  const cfg = await lerCfg();
  if (!cfg.avisos.bossGlobal) return;
  const { st = {} } = await chrome.storage.local.get('st');
  const agora = Date.now();
  st.papagaioIds = st.papagaioIds || [];
  if (st.papagaioIds.includes(msg.id)) return;
  st.papagaioIds = [...st.papagaioIds, msg.id].slice(-30);
  st.papagaioLog = [...(st.papagaioLog || []), { em: agora, id: msg.id, zona: msg.zona, tipo: msg.tipoBoss || null, trecho: msg.trecho }].slice(-10);
  if (msg.surgiu) {
    // surgiu agora: busca vida e tipo; se o servidor ainda não mostrar a rodada, avisa só com o anúncio
    const msgs = [];
    let r = null;
    try { r = (await getApi('/boss-global/atual')).rodada; } catch { /* avisa sem os detalhes */ }
    if (r?.status === 'ativo' && r.zonaId === msg.zona) await verificarBoss(st, agora, msgs, r);
    else {
      const jaVisto = st.boss?.status === 'ativo' && st.boss.zona === msg.zona && agora - st.boss.inicioMs < 20 * 60e3;
      if (!jaVisto) {
        const qual = msg.tipoBoss === 'pesca' ? '🎣 PESCA · ' : msg.tipoBoss === 'caca' ? '⚔️ CAÇA · ' : '';
        msgs.push(`🏴‍☠️ <b>${qual}${SP.esc(msg.boss || 'Boss Global')}</b> acabou de surgir em <b>${SP.esc(SP.nomeZona(msg.zona))}</b>!`);
        st.bossSurgiu = { zona: msg.zona, em: agora };
      }
    }
    await chrome.storage.local.set({ st });
    if (msgs.length) await enviar(cfg, msgs);
    return;
  }
  if (msg.zona && jaAvisouChegada(st, msg.zona, agora)) { await chrome.storage.local.set({ st }); return; }
  if (!msg.tipoBoss) {
    // o anúncio não trouxe o tipo: o servidor pode já mostrar a próxima rodada
    try {
      const r = (await getApi('/boss-global/atual')).rodada;
      if (r?.zonaId === msg.zona && (r.inicioMs > agora || r.status === 'ativo')) { msg.tipoBoss = r.tipo; msg.boss = r.bossNome; }
    } catch { /* avisa sem o tipo */ }
  }
  st.ultimoAvisoBoss = { zona: msg.zona, em: agora };
  await chrome.storage.local.set({ st });
  st.papagaioPendente = { zona: msg.zona, em: agora, tipo: msg.tipoBoss || null };
  await chrome.storage.local.set({ st });
  await enviar(cfg, [textoChegada(msg.boss, msg.zona, (msg.em || agora) + 5 * 60e3, agora, msg.tipoBoss)]);
}

async function enviar(cfg, msgs) {
  // junta avisos curtos numa mensagem só; relatórios vão separados
  const blocos = [];
  let atual = '';
  for (const m of msgs) {
    if ((atual + '\n\n' + m).length > 3500) { blocos.push(atual); atual = m; }
    else atual = atual ? atual + '\n\n' + m : m;
  }
  if (atual) blocos.push(atual);
  for (const b of blocos) {
    const r = await SP.telegram(cfg, b);
    if (!r.ok) console.warn('[ajudante] telegram:', r.erro);
  }
  if (cfg.desktop) {
    for (const m of msgs.slice(0, 3)) {
      const txt = m.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
      const [titulo, ...resto] = txt.split('\n');
      chrome.notifications.create({ type: 'basic', iconUrl: 'icone.png', title: titulo.slice(0, 80), message: resto.join('\n').slice(0, 250) || ' ' });
    }
  }
}
