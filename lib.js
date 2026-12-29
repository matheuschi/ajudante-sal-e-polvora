// Código compartilhado entre o service worker (background.js) e as páginas (painel/popup).
// Sem DOM aqui: o service worker não tem DOMParser.

const SP = (() => {
  const API = 'https://api.salepolvora.com.br/v1';
  const SITE = 'https://salepolvora.com.br';
  // atualizações: a extensão compara a versão dela com a do GitHub
  const REPO = 'https://github.com/matheuschi/ajudante-sal-e-polvora';
  // apoio ao projeto (botão 💛 Apoiar)
  const APOIO = { pix: '446c7438-fbb4-4d83-95dd-54a5960ddbb0', capitao: 'CloudBr' };
  const REPO_MANIFEST = 'https://raw.githubusercontent.com/matheuschi/ajudante-sal-e-polvora/main/manifest.json';
  const REPO_ZIP = REPO + '/archive/refs/heads/main.zip';
  const REPO_COMO_ATUALIZAR = REPO + '#atualizar-para-uma-vers%C3%A3o-nova';
  // 1 se a > b, -1 se a < b, 0 se iguais ("0.4.10" > "0.4.9")
  function compararVersao(a, b) {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; }
    return 0;
  }
  // faixa "versão nova" para popup e painel (vazio se está em dia)
  function faixaAtualizacao(atu, atual) {
    if (!atu?.ultima || compararVersao(atu.ultima, atual) <= 0) return '';
    return `<div class="novaVersao">🆕 <b>Versão ${esc(atu.ultima)} disponível</b> (você tem a ${esc(atual)})
      <span><a href="${REPO_ZIP}" target="_blank">⬇ Baixar</a> · <a href="${REPO_COMO_ATUALIZAR}" target="_blank">como atualizar</a></span></div>`;
  }

  const CFG_PADRAO = {
    telegramToken: '',
    telegramChat: '',
    desktop: true,
    avisos: {
      voltando: true,       // barco iniciou a volta (com horário de chegada)
      chegou: true,         // barco atracou + relatório da viagem
      oficios: true,        // cada encomenda de ofício pronta
      filaVazia: true,      // a fila de uma bancada acabou
      obras: true,          // obra de prédio terminou
      eventos: true,        // Serpente / Kraken / etc. começando
      eventosMin: 10,       // quantos minutos antes
      escudo: true,         // escudo PvP acabou
      pvp: true,            // houve um encontro PvP
      pratos: false,        // prato da Taverna expirou
      producaoHoras: 0,     // lembrar de coletar a produção N horas depois da última coleta (0 = desligado)
      bauPct: 0,            // avisar quando o baú do navio passar de X% (0 = desligado)
      cascoPct: 0,          // avisar quando o casco ficar abaixo de X% (0 = desligado)
      sessao: true,         // avisar quando a sessão do jogo cair
      chamada: true,        // lembrar da Chamada do dia se ainda não pegou
      chamadaHora: 20,      // a partir de que hora lembrar
      resumoDia: true,      // resumo do dia no Telegram
      resumoHora: 23,       // a que horas mandar o resumo do dia (0–23)
      armazemPct: 90,       // armazém passou de X% dos lugares (0 = desligado)
      relatorioMinMin: 5,   // viagens mais curtas que N min só geram relatório se vier relíquia (0 = sempre)
      bossGlobal: true,     // Boss Global (Galeão Fantasma / Leviatã Abissal): aviso do Papagaio, surgiu e resultado
      minhaPlanta: true,    // você pegou uma planta (qualquer raridade)
      minhaPeca: true,      // você pegou uma peça
      minhaReliquia: true,  // você pegou uma relíquia
      papPlanta: true,      // Papagaio: alguém pegou planta lendária
      papPeca: true,        // Papagaio: alguém pegou peça
      papReliquia: true,    // Papagaio: alguém pegou relíquia
      papForja: true,       // Papagaio: alguém forjou um navio lendário
      expedicao: true,      // Expedição terminou (concluída ou falhou): ir ver o relatório
      expedicaoVoto: true,  // votação aberta na Expedição, ou grupo da fila completo (15 min para aceitar)
      fantasma: true,       // Ilha do Fantasma (emerge às 0h e às 12h, fica 30 min)
      fantasmaMin: 5        // quantos minutos antes avisar (0 = só quando emergir)
    }
  };

  const NOMES_ZONA = {
    baixio: 'Baixio do Peixe', mata: 'Mata Afogada', areal: 'Areal do Âmbar', cemiterio: 'Cemitério de Naus',
    recife: 'Recife das Pérolas', canal: 'Canal dos Tubarões', 'farol-partido': 'Farol Partido', redemoinho: 'Olho do Redemoinho',
    'nevoa-alta': 'Névoa Alta', 'baia-dos-afogados': 'Baía dos Afogados', 'sino-submerso': 'Sino Submerso',
    'mastros-partidos': 'Mastros Partidos', 'passo-do-nevoeiro': 'Passo do Nevoeiro', 'farois-mortos': 'Ilha dos Faróis Mortos',
    'fossa-cinzenta': 'Fossa Cinzenta', 'trono-fantasma': 'Trono do Navio-Fantasma', 'jardim-de-coral': 'Jardim de Coral',
    'atol-das-tartarugas': 'Atol das Tartarugas', 'lagoa-esmeralda': 'Lagoa Esmeralda', 'arco-das-raias': 'Arco das Raias',
    'recife-rubro': 'Recife Rubro', 'cidade-das-conchas': 'Cidade das Conchas', 'abismo-azul': 'Abismo Azul',
    'coroa-do-leviata': 'Coroa do Leviatã'
  };
  // Situação da aba do jogo para o aviso do Papagaio: [texto, classe]
  function situacaoDaAba(st, agora = Date.now()) {
    const a = st?.aba;
    if (a?.precisaF5) return ['⚠ recarregue a aba do jogo (F5)', 'falta'];
    if (!a || agora - a.em > 5 * 60 * 1000) return ['jogo fechado — Papagaio não é ouvido', 'falta'];
    if (!a.ouvido) return ['⚠ recarregue a aba do jogo (F5)', 'falta'];
    if (!a.ws) return ['aba aberta, conexão do jogo ainda não abriu', 'falta'];
    return ['✔ escutando o Papagaio', 'ok'];
  }
  const nomeZona = id => NOMES_ZONA[id] || bonito(id || '?');

  const NOMES_PROFISSAO = { artilharia: 'Artilharia', carpintaria: 'Carpintaria', cartografia: 'Cartografia', pesca: 'Pesca' };

  const NOMES_PREDIO = {
    centro: 'Centro', canteiro: 'Canteiro', armazem: 'Armazém', estaleiro: 'Estaleiro', emporio: 'Empório',
    serraria: 'Serraria', tecelagem: 'Tecelagem', forja: 'Forja', viveiro_pesca: 'Viveiro de Pesca',
    fazenda_algas: 'Fazenda de Algas', banco_ostras: 'Banco de Ostras', taverna: 'Taverna', guilda: 'Guilda',
    beco: 'Beco', farol: 'Farol', enzovia: 'Enzovia', oficina: 'Oficina Naval', observatorio: 'Observatório',
    muralha: 'Muralha', torre_canhao: 'Torre de Canhões', quartel: 'Quartel', aterro: 'Aterro'
  };
  const PREDIOS_PRODUCAO = ['serraria', 'tecelagem', 'forja', 'viveiro_pesca', 'fazenda_algas', 'banco_ostras'];

  const EMOJI_RARIDADE = { comum: '⚪', incomum: '🟢', raro: '🔵', epico: '🟣', lendario: '🟠', mitico: '🔴' };
  const ORDEM_RARIDADE = { mitico: 0, lendario: 1, epico: 2, raro: 3, incomum: 4, comum: 5 };

  // ---------- normalização / nomes ----------
  const semAcento = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const chave = s => semAcento(String(s)).toLowerCase().replace(/_/g, '-').replace(/[^a-z0-9:]+/g, '-').replace(/^-|-$/g, '');

  function bonito(id) {
    let s = String(id);
    let prefixo = '';
    const m = s.match(/^([a-z]+):(.+)$/);
    if (m) {
      const p = { mapa: 'Mapa', planta: 'Planta', procurado: 'Procurado', util: '', mat: '', peca: 'Peça' }[m[1]];
      prefixo = p ? p + ': ' : '';
      s = m[2];
    }
    const bau = s.match(/^bau_tier_([a-z]+)$/);
    if (bau) s = 'baú de ' + bau[1];
    s = s.replace(/[-_]/g, ' ');
    const r = prefixo + s;
    return r.charAt(0).toUpperCase() + r.slice(1);
  }

  // nomes: mapa chave -> nome bonito (vem da wiki, guardado no storage)
  function nomeItem(id, nomes) {
    if (!id) return '?';
    id = String(id);
    // "bau_tier_ouro:brumas" -> "Baú de ouro (brumas)"
    const bau = id.match(/^bau_tier_([a-z]+):(.+)$/);
    if (bau) return `Baú de ${bau[1]} (${bau[2]})`;
    // "bau_raro_madeira:corais" -> "Baú raro de madeira (corais)"
    const bauR = id.match(/^bau_raro_([a-z]+):(.+)$/);
    if (bauR) return `Baú raro de ${bauR[1]} (${bauR[2]})`;
    const k = chave(id);
    if (nomes && nomes[k]) return nomes[k];
    const pref = id.match(/^([a-z]+):(.+)$/);
    if (pref) {
      const p = { mapa: 'Mapa', planta: 'Planta', procurado: 'Procurado', peca: 'Peça' }[pref[1]];
      const ultimo = pref[2].split(':').pop();   // "planta:decoracao:poste_natal" -> "poste_natal"
      const nome = nomes?.[chave(pref[2])] || nomes?.[chave(ultimo)];
      if (nome || p) return (p ? p + ': ' : '') + (nome || bonito(ultimo));
    }
    return bonito(id);
  }

  // ---------- formatação ----------
  const fmtN = n => Math.round(n || 0).toLocaleString('pt-BR');
  function fmtDur(ms) {
    if (ms == null || !isFinite(ms)) return '—';
    const neg = ms < 0; ms = Math.abs(ms);
    const min = Math.round(ms / 60000);
    const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    let s = d ? `${d}d ${h}h` : h ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`;
    return neg ? '-' + s : s;
  }
  const fmtHora = ms => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function fmtQuando(ms) {
    const d = new Date(ms), hoje = new Date();
    const mesmoDia = d.toDateString() === hoje.toDateString();
    return mesmoDia ? fmtHora(ms) : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // ---------- telegram ----------
  async function telegram(cfg, texto) {
    if (!cfg.telegramToken || !cfg.telegramChat) return { ok: false, erro: 'Telegram não configurado' };
    if (texto.length > 4000) texto = texto.slice(0, 3990) + '\n…';
    try {
      const r = await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: cfg.telegramChat, text: texto, parse_mode: 'HTML', disable_web_page_preview: true })
      });
      const j = await r.json();
      return j.ok ? { ok: true } : { ok: false, erro: j.description || 'erro do Telegram' };
    } catch (e) {
      return { ok: false, erro: String(e) };
    }
  }

  async function detectarChat(token) {
    const r = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
    const j = await r.json();
    if (!j.ok) throw new Error(j.description || 'token inválido');
    const msgs = (j.result || []).map(u => u.message || u.edited_message || u.channel_post).filter(Boolean);
    if (!msgs.length) throw new Error('Nenhuma mensagem encontrada. Mande um "oi" para o seu bot no Telegram e tente de novo.');
    const ult = msgs[msgs.length - 1];
    return { id: String(ult.chat.id), nome: ult.chat.first_name || ult.chat.title || ult.chat.username || '' };
  }

  // ---------- wiki: nomes dos itens (regex, funciona no service worker) ----------
  async function carregarNomesDaWiki() {
    const nomes = {};
    for (const secao of ['itens', 'especies']) {
      const h = await fetch(`${SITE}/wiki/${secao}`).then(r => r.text());
      for (const m of h.matchAll(/href="\/wiki\/(?:itens|especies)\/([^"]+)"><span[^>]*>([^<]+)<\/span>/g)) {
        nomes[chave(m[1])] = m[2].replace(/&amp;/g, '&').trim();
      }
    }
    return nomes;
  }

  // ---------- caça ou pesca ----------
  // O modo vem do navio durante a viagem; viagens antigas sem ele: gastou isca = pesca, senão caça.
  function modoDaViagem(v) {
    const m = semAcento(String(v?.modo || '')).toLowerCase();
    if (m.startsWith('pesc')) return 'pesca';
    if (m.startsWith('cac')) return 'caca';
    return (v?.iscas || 0) > 0 ? 'pesca' : 'caca';
  }
  const NOME_MODO = { caca: '⚔️ Caça', pesca: '🎣 Pesca' };

  // ---------- relatório da viagem ----------
  function raridadesDoDiario(diario) {
    const r = {};
    for (const d of diario || []) {
      const lances = [...(d.lance?.lances || []), ...(d.evento?.lances || [])];
      for (const l of lances) if (l.item && l.raridade) r[l.item] = l.raridade;
    }
    return r;
  }

  function resumoDaViagem(u, extra = {}) {
    // u = situacao.ultima
    return {
      zona: u.zona, setor: u.setor, modo: extra.modo || '',
      partidaMs: u.partidaMs, chegadaMs: u.chegadaMs, motivo: u.motivo,
      coletado: u.coletado || {}, ficou: u.ficou || {},
      xp: u.xp || 0, ouroEventos: u.ouroEventos || 0,
      ouroPeixes: u.ouroDosPeixes || 0, ouroMercante: u.ouroDoMercante || 0,
      provisoes: u.provisoes || 0, iscas: u.iscas || 0, kits: u.kitsUsados || 0,
      casco: u.casco, cascoMax: u.cascoMax,
      raridades: raridadesDoDiario(u.diario),
      novas: Array.isArray(u.novas) ? u.novas : [], premios: u.premios || [], reliquias: Array.isArray(u.reliquias) ? u.reliquias : []
    };
  }

  function textoDoRelatorio(v, nomes) {
    const dur = (v.chegadaMs || 0) - (v.partidaMs || 0);
    const horas = dur > 0 ? dur / 3600000 : 0;
    const itens = Object.entries(v.coletado).filter(([, q]) => q > 0)
      .sort((a, b) => {
        const ra = ORDEM_RARIDADE[v.raridades[a[0]]] ?? 9, rb = ORDEM_RARIDADE[v.raridades[b[0]]] ?? 9;
        return ra - rb || b[1] - a[1];
      });
    const totalUn = itens.reduce((s, [, q]) => s + q, 0);
    const L = [];
    L.push(`⚓ <b>Barco atracou</b> — ${esc(nomeZona(v.zona))}${v.setor ? ' (' + esc(v.setor) + ')' : ''}${v.modo ? ' · ' + NOME_MODO[modoDaViagem(v)] : ''}`);
    L.push(`⏱ ${fmtDur(dur)} · ⭐ XP +${fmtN(v.xp)} · 💰 eventos +${fmtN(v.ouroEventos)}`);
    if (horas > 0.05) L.push(`📈 por hora: XP ${fmtN(v.xp / horas)} · ouro ${fmtN(v.ouroEventos / horas)}`);
    L.push('');
    L.push(`📦 <b>Itens</b> (${itens.length} tipos, ${fmtN(totalUn)} un.)`);
    for (const [id, q] of itens.slice(0, 40)) {
      const e = EMOJI_RARIDADE[v.raridades[id]] || '▫️';
      const ph = horas > 0.05 ? ` <i>(${fmtN(q / horas)}/h)</i>` : '';
      L.push(`${e} ${esc(nomeItem(id, nomes))} ×${fmtN(q)}${ph}`);
    }
    if (itens.length > 40) L.push(`… e mais ${itens.length - 40}`);
    const ficou = Object.entries(v.ficou).filter(([, q]) => q > 0);
    if (ficou.length) {
      L.push('');
      L.push('⚠️ <b>Não coube no armazém:</b> ' + ficou.map(([id, q]) => `${esc(nomeItem(id, nomes))} ×${fmtN(q)}`).join(', '));
    }
    L.push('');
    L.push(`🍖 gasto: provisões ${fmtN(v.provisoes)} · iscas ${fmtN(v.iscas)} · kits ${fmtN(v.kits)}`);
    if (v.cascoMax) L.push(`🛟 casco ${fmtN(v.casco)}/${fmtN(v.cascoMax)} (${Math.round(100 * v.casco / v.cascoMax)}%)`);
    if (v.motivo && v.motivo !== 'chamado') L.push(`ℹ️ motivo da volta: ${esc(v.motivo)}`);
    if (v.novas?.length) L.push(`🆕 novas no Caderno: ${v.novas.map(x => esc(nomeItem(x.item || x.id || x, nomes))).join(', ')}`);
    if (v.reliquias?.length) {
      const nomesRel = v.reliquias.map(r => esc(nomeItem(typeof r === 'string' ? r : (r.id || r.reliquia || r.item || '?'), nomes)));
      L.splice(1, 0, `🏺 <b>RELÍQUIA!</b> ${nomesRel.join(', ')}`);
    }
    return L.join('\n');
  }

  // nome do produto de uma encomenda de ofício
  function produtoDaEncomenda(n, prof, enc) {
    if (enc.item) return enc.item;
    if (enc.produto) return enc.produto;
    const rec = (n.receitas?.[prof] || []).find(r => r.modo === enc.modo || r.id === enc.modo);
    return rec?.produto || String(enc.modo || 'encomenda').replace(/^receita:/, '');
  }

  return {
    API, SITE, APOIO, REPO, REPO_MANIFEST, REPO_ZIP, REPO_COMO_ATUALIZAR, compararVersao, faixaAtualizacao, CFG_PADRAO, NOMES_PROFISSAO, NOMES_ZONA, nomeZona, situacaoDaAba, NOMES_PREDIO, PREDIOS_PRODUCAO, EMOJI_RARIDADE,
    modoDaViagem, NOME_MODO, chave, bonito, nomeItem, fmtN, fmtDur, fmtHora, fmtQuando, esc,
    telegram, detectarChat, carregarNomesDaWiki, resumoDaViagem, textoDoRelatorio, produtoDaEncomenda, raridadesDoDiario
  };
})();

if (typeof self !== 'undefined') self.SP = SP;
