// Roda nas páginas do jogo. Não faz pedidos ao servidor: só repassa para a extensão o que
// papagaio.js copiou das respostas que o próprio jogo recebe (dados do navio e aviso do Papagaio).
// Não clica em nada nem altera o jogo.
(() => {
  // Depois de um ↻ na extensão, o script antigo que ficou na aba perde a ligação (chrome.runtime some).
  // Aí só um F5 resolve; até lá, fica quieto em vez de gerar erro.
  function enviar(msg) {
    try { if (chrome.runtime?.id) chrome.runtime.sendMessage(msg).catch(() => {}); } catch { /* aba precisa de F5 */ }
  }
  // Diz à extensão se esta aba está escutando o Papagaio (sem pedir nada ao servidor).
  let wsAberto = false;
  const noJogo = location.pathname.startsWith('/jogar');
  function status() {
    if (!noJogo) return;
    enviar({ tipo: 'abaStatus', ouvido: document.documentElement.dataset.spAjudante === '1', ws: wsAberto });
  }
  setTimeout(status, 3000);
  setInterval(status, 2 * 60 * 1000);

  window.addEventListener('message', e => {
    if (e.source !== window || e.data?.fonte !== 'sp-ajudante') return;
    if (e.data.tipo === 'wsAberto') { wsAberto = true; status(); return; }
    if (e.data.tipo === 'snapshotDoJogo' && e.data.dados?.navio) {
      enviar({ tipo: 'snapshot', dados: e.data.dados });
    } else if (e.data.tipo === 'bossDoJogo' && e.data.rodada) {
      enviar({ tipo: 'bossDoJogo', rodada: e.data.rodada });
    } else if (e.data.tipo === 'expedicoesDoJogo' && e.data.dados?.agoraMs) {
      enviar({ tipo: 'expedicoesDoJogo', dados: e.data.dados });
    } else if (e.data.tipo === 'papagaioAchado') {
      const { id, tipoAchado, capitao, item } = e.data;
      if (!['reliquia', 'planta', 'peca', 'navio_forjado'].includes(tipoAchado)) return;
      enviar({ tipo: 'papagaioAchado', id: String(id).slice(0, 160), tipoAchado, capitao: String(capitao).slice(0, 60), item: String(item).slice(0, 80) });
    } else if (e.data.tipo === 'papagaioBoss') {
      const { id, zona, boss, tipoBoss, surgiu, em, trecho } = e.data;
      enviar({ tipo: 'papagaioBoss', id: String(id).slice(0, 80), zona, boss, tipoBoss, surgiu: !!surgiu, em, trecho: String(trecho || '').slice(0, 240) });
    }
  });
})();
