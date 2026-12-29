// Roda no "mundo" da página do jogo (world: MAIN), antes do jogo abrir o websocket.
// O jogo recebe os anúncios do Papagaio Fofoqueiro por um websocket binário (protocolo "salepolvora.pb.v2").
// Não decodificamos o protobuf: os textos (ids e nomes de zona) vêm em UTF-8 dentro da mensagem, então
// basta procurar o id que termina em ":aviso5" (aviso de 5 min do Boss Global) e o nome da zona.
// Só lê as mensagens que chegam; não envia nada ao servidor.
(() => {
  const ZONAS = ['coroa-do-leviata', 'cidade-das-conchas', 'atol-das-tartarugas', 'baia-dos-afogados', 'passo-do-nevoeiro',
    'mastros-partidos', 'jardim-de-coral', 'lagoa-esmeralda', 'arco-das-raias', 'fossa-cinzenta', 'trono-fantasma',
    'farois-mortos', 'sino-submerso', 'farol-partido', 'recife-rubro', 'abismo-azul', 'nevoa-alta', 'redemoinho',
    'cemiterio', 'baixio', 'recife', 'canal', 'areal', 'mata'];
  const NOMES = { baixio: 'Baixio do Peixe', mata: 'Mata Afogada', areal: 'Areal do Âmbar', cemiterio: 'Cemitério de Naus',
    recife: 'Recife das Pérolas', canal: 'Canal dos Tubarões', 'farol-partido': 'Farol Partido', redemoinho: 'Olho do Redemoinho',
    'nevoa-alta': 'Névoa Alta', 'baia-dos-afogados': 'Baía dos Afogados', 'sino-submerso': 'Sino Submerso',
    'mastros-partidos': 'Mastros Partidos', 'passo-do-nevoeiro': 'Passo do Nevoeiro', 'farois-mortos': 'Faróis Mortos',
    'fossa-cinzenta': 'Fossa Cinzenta', 'trono-fantasma': 'Trono do Navio-Fantasma', 'jardim-de-coral': 'Jardim de Coral',
    'atol-das-tartarugas': 'Atol das Tartarugas', 'lagoa-esmeralda': 'Lagoa Esmeralda', 'arco-das-raias': 'Arco das Raias',
    'recife-rubro': 'Recife Rubro', 'cidade-das-conchas': 'Cidade das Conchas', 'abismo-azul': 'Abismo Azul', 'coroa-do-leviata': 'Coroa do Leviatã' };
  const Original = window.WebSocket;
  if (!Original || Original.__spAjudante) return;
  const dec = new TextDecoder('utf-8', { fatal: false });
  const vistos = new Set();

  // ---------- anúncios de achado (relíquia, planta lendária, peça) ----------
  // O jogo recebe { id, tipo, capitao, item, duracaoMs }. Em binário (protobuf) lemos só os campos de texto.
  const TIPOS_ACHADO = ['reliquia', 'planta', 'peca', 'navio_forjado'];
  // o boss também vem como anúncio: 'boss_global' (surgiu) ou aviso de 5 min ('boss_global_aviso', ou id terminado em ':aviso5')
  const TIPOS_BOSS = ['boss_global', 'boss_global_aviso'];
  const zonaDe = t => ZONAS.includes(t) ? t : (Object.entries(NOMES).find(([, n]) => n === t) || [null])[0];
  // Galeão = caça; Leviatã (a serpente) = pesca. O nome vale só no campo do boss: "Coroa do Leviatã" é uma zona.
  function tipoDoBoss(nome, resto) {
    if (/serpente|leviat/i.test(nome) && !zonaDe(nome)) return 'pesca';
    if (/gale[ãa]o/i.test(nome)) return 'caca';
    if (/Leviat[ãa] Abissal|serpente|(?<![a-zà-ú])pesca(?![a-zà-ú])/i.test(resto)) return 'pesca';
    if (/Gale[ãa]o Fantasma|(?<![a-zà-ú])ca[cç]a(?![a-zà-ú])/i.test(resto)) return 'caca';
    return null;
  }
  const achadosVistos = new Set();
  const itemValido = (tipo, item) => typeof item === 'string' && item.trim() && item.length <= 80 &&
    (tipo === 'planta' ? item.startsWith('planta:') : tipo === 'peca' ? item.startsWith('peca:') : tipo === 'navio_forjado' ? true : !item.includes(':'));

  // lê um protobuf sem saber o esquema: devolve [{n, s, sub}] (s = texto, sub = mensagem interna)
  function lerPb(b, ini, fim, prof) {
    const campos = [];
    let i = ini;
    const varint = () => { let v = 0, m = 1, x; do { if (i >= fim) throw 0; x = b[i++]; v += (x & 127) * m; m *= 128; } while (x & 128 && m < 2 ** 63); return v; };
    while (i < fim) {
      const k = varint(), n = Math.floor(k / 8), w = k % 8;
      if (n < 1) throw 0;
      if (w === 0) varint();
      else if (w === 1) { i += 8; if (i > fim) throw 0; }
      else if (w === 5) { i += 4; if (i > fim) throw 0; }
      else if (w === 2) {
        const len = varint(), a = i, z = i + len;
        if (z > fim) throw 0;
        let s = null, sub = null;
        try { const t = dec.decode(b.subarray(a, z)); if (!/[\x00-\x08\x0e-\x1f\ufffd]/.test(t)) s = t; } catch { /* não é texto */ }
        if (prof < 8 && len) { try { sub = lerPb(b, a, z, prof + 1); } catch { sub = null; } }
        campos.push({ n, s, sub });
        i = z;
      } else throw 0;
    }
    return campos;
  }
  function acharNoPb(campos, saida) {
    const textos = campos.filter(c => c.s != null);
    const tipoC = textos.find(c => TIPOS_ACHADO.includes(c.s));
    if (tipoC) {
      const porN = n => textos.find(c => c.n === n)?.s;
      let item = porN(tipoC.n + 2), capitao = porN(tipoC.n + 1), id = porN(tipoC.n - 1);
      if (!itemValido(tipoC.s, item)) {   // ordem dos campos diferente: procura pelo formato
        const outros = textos.filter(c => c !== tipoC);
        item = outros.find(c => itemValido(tipoC.s, c.s) && /^(planta|peca):/.test(c.s))?.s || item;
      }
      if (itemValido(tipoC.s, item) && capitao) saida.push({ id: id || `${tipoC.s}|${capitao}|${item}`, tipo: tipoC.s, capitao, item });
    }
    const bossC = textos.find(c => TIPOS_BOSS.includes(c.s));
    if (bossC) {
      const porN = n => textos.find(c => c.n === n)?.s;
      const zona = zonaDe(porN(bossC.n + 2)) || textos.map(c => zonaDe(c.s)).find(Boolean);
      const id = porN(bossC.n - 1);
      if (zona && id) saida.push({ id, tipo: bossC.s, capitao: porN(bossC.n + 1) || '', item: zona, resto: textos.map(c => c.s).join(' ') });
    }
    for (const c of campos) if (c.sub) acharNoPb(c.sub, saida);
  }
  function acharNoJson(o, saida, prof = 0) {
    if (!o || typeof o !== 'object' || prof > 8) return;
    if (TIPOS_ACHADO.includes(o.tipo) && typeof o.capitao === 'string' && itemValido(o.tipo, o.item)) {
      saida.push({ id: String(o.id || `${o.tipo}|${o.capitao}|${o.item}`), tipo: o.tipo, capitao: o.capitao, item: o.item });
    }
    if (TIPOS_BOSS.includes(o.tipo) && o.id && zonaDe(o.item)) saida.push({ id: String(o.id), tipo: o.tipo, capitao: String(o.capitao || ''), item: zonaDe(o.item), resto: Object.values(o).filter(x => typeof x === 'string').join(' ') });
    for (const v of Object.values(o)) acharNoJson(v, saida, prof + 1);
  }
  function analisarAchados(dados, txt) {
    if (!/reliquia|planta|peca|navio_forjado|boss_global/.test(txt)) return false;
    let achouBoss = false;
    const achados = [];
    try {
      if (typeof dados === 'string') acharNoJson(JSON.parse(dados), achados);
      else { const b = dados instanceof ArrayBuffer ? new Uint8Array(dados) : new Uint8Array(dados.buffer, dados.byteOffset, dados.byteLength); acharNoPb(lerPb(b, 0, b.length, 0), achados); }
    } catch { /* formato desconhecido */ }
    for (const a of achados) {
      if (TIPOS_BOSS.includes(a.tipo)) {
        achouBoss = true;
        if (vistos.has(a.id)) continue;
        vistos.add(a.id);
        const tipoBoss = tipoDoBoss(a.capitao, a.resto + ' ' + txt);
        const boss = tipoBoss === 'pesca' ? 'Leviatã Abissal' : tipoBoss === 'caca' ? 'Galeão Fantasma' : null;
        window.postMessage({ fonte: 'sp-ajudante', tipo: 'papagaioBoss', id: a.id, zona: a.item, boss, tipoBoss,
          surgiu: a.tipo === 'boss_global' && !a.id.endsWith(':aviso5'), trecho: a.resto, em: Date.now() }, location.origin);
        continue;
      }
      if (achadosVistos.has(a.id)) continue;
      achadosVistos.add(a.id);
      window.postMessage({ fonte: 'sp-ajudante', tipo: 'papagaioAchado', id: a.id, tipoAchado: a.tipo, capitao: a.capitao, item: a.item, em: Date.now() }, location.origin);
    }
    return achouBoss;
  }

  function analisar(dados) {
    let txt;
    try {
      if (typeof dados === 'string') txt = dados;
      else if (dados instanceof ArrayBuffer) txt = dec.decode(new Uint8Array(dados));
      else if (ArrayBuffer.isView(dados)) txt = dec.decode(dados);
      else return;
    } catch { return; }
    try { if (analisarAchados(dados, txt)) return; } catch { /* nunca atrapalha o jogo */ }
    // não deu para ler o anúncio campo a campo: procura o aviso de 5 min no texto
    if (!txt.includes('aviso5') && !txt.includes('boss_global')) return;
    const m = txt.match(/[\w.:-]{0,60}:aviso5/);
    const id = m ? m[0].replace(/^[^a-z0-9]+/i, '') : null;
    if (!id || vistos.has(id)) return;
    vistos.add(id);
    // a zona pode vir como id (baixio) ou como nome (Baixio do Peixe)
    const zona = ZONAS.find(z => txt.includes(z)) || (Object.entries(NOMES).find(([, n]) => txt.includes(n)) || [null])[0];
    const trecho = txt.slice(Math.max(0, txt.indexOf(id) - 40), txt.indexOf(id) + 200).replace(/[^\x20-\x7E\u00C0-\u017F]/g, '·');
    const boss = (txt.match(/Gale[ãa]o Fantasma|Leviat[ãa] Abissal/) || [null])[0];
    // o tipo pode vir no id do aviso ou num campo que o jogo não mostra (caca/pesca)
    const tipoBoss = /Leviat[ãa] Abissal|\bpesca\b/i.test(txt) ? 'pesca' : /Gale[ãa]o Fantasma|\bca[cç]a\b/i.test(txt) ? 'caca' : null;
    window.postMessage({ fonte: 'sp-ajudante', tipo: 'papagaioBoss', id, zona, boss, tipoBoss, trecho, em: Date.now() }, location.origin);
  }

  function Embrulhado(url, protocolos) {
    const ws = protocolos === undefined ? new Original(url) : new Original(url, protocolos);
    try { ws.addEventListener('message', e => analisar(e.data)); } catch { /* ignora */ }
    try { if (String(url).includes('salepolvora')) window.postMessage({ fonte: 'sp-ajudante', tipo: 'wsAberto' }, location.origin); } catch { /* ignora */ }
    return ws;
  }
  Embrulhado.prototype = Original.prototype;
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Embrulhado[k] = Original[k];
  Embrulhado.__spAjudante = true;
  window.WebSocket = Embrulhado;
  // marca na página que o ouvido está ligado (o content.js lê isso)
  try { document.documentElement.dataset.spAjudante = '1'; } catch { /* ignora */ }

  // Aproveita as respostas de /v1/eu/navio que o próprio jogo já pede, para a extensão não precisar
  // fazer leituras extras enquanto o jogo está aberto. Só copia a resposta; não muda nada.
  const fetchOriginal = window.fetch;
  let ultimoEnvio = 0, ultimoBoss = 0, ultimaExped = 0;
  window.fetch = function (entrada, opcoes) {
    const p = fetchOriginal.apply(this, arguments);
    try {
      const url = typeof entrada === 'string' ? entrada : entrada?.url || String(entrada);
      const metodo = (opcoes?.method || entrada?.method || 'GET').toUpperCase();
      if (metodo === 'GET' && /api\.salepolvora\.com\.br\/v1\/eu\/navio(\?|$)/.test(url)) {
        p.then(r => {
          if (!r.ok || Date.now() - ultimoEnvio < 20000) return;
          ultimoEnvio = Date.now();
          r.clone().json().then(dados => {
            window.postMessage({ fonte: 'sp-ajudante', tipo: 'snapshotDoJogo', dados }, location.origin);
          }).catch(() => {});
        }).catch(() => {});
      } else if (metodo === 'GET' && /api\.salepolvora\.com\.br\/v1\/boss-global\/atual(\?|$)/.test(url)) {
        p.then(r => {
          if (!r.ok || Date.now() - ultimoBoss < 30000) return;
          ultimoBoss = Date.now();
          r.clone().json().then(dados => {
            window.postMessage({ fonte: 'sp-ajudante', tipo: 'bossDoJogo', rodada: dados?.rodada || null }, location.origin);
          }).catch(() => {});
        }).catch(() => {});
      }
      else if (metodo === 'GET' && /salepolvora\.com\.br\/v1\/expedicoes\/hub(\?|$)/.test(url)) {
        p.then(r => {
          if (!r.ok || Date.now() - ultimaExped < 15000) return;
          ultimaExped = Date.now();
          r.clone().json().then(dados => {
            window.postMessage({ fonte: 'sp-ajudante', tipo: 'expedicoesDoJogo', dados }, location.origin);
          }).catch(() => {});
        }).catch(() => {});
      }
    } catch { /* nunca atrapalha o jogo */ }
    return p;
  };
})();
