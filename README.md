# Ajudante do Sal & Pólvora

Extensão do Chrome que lê os dados da **sua** conta (a mesma API que o jogo usa, com o seu login) e:

- 🔔 **Avisa no Telegram** quando: o barco começa a voltar (com horário de chegada), o barco atraca,
  cada encomenda de ofício fica pronta, a fila de uma bancada acaba, uma obra termina,
  um evento (Serpente / Kraken) vai começar, o escudo PvP acaba, houve encontro PvP, a sessão caiu.
  armazém acima de 90% dos lugares (ou a carga do navio não vai caber), Chamada do dia ainda não pega (a partir das 20 h),
  **Boss Global** (Galeão Fantasma / Leviatã Abissal): o aviso do Papagaio 5 min antes com a zona, quando o boss surge e os seus Baús de Mithril.
  **Drops**: quando você pega uma planta (qualquer raridade), uma peça (ainda no mar, pelo baú do navio) ou uma relíquia (na volta),
  e quando o **Papagaio** anuncia que alguém pegou planta lendária, peça ou relíquia, ou forjou um navio lendário (precisa do jogo aberto no Chrome).
  Cada aviso liga e desliga em Telegram e avisos; todos vêm ligados.
  Opcionais: baú do navio acima de X%, casco abaixo de X%, lembrete de coletar a produção, prato da Taverna acabou.
- 🔴 **Aba Ao vivo no painel**: a viagem atual (zona, modo, ouro da viagem, tempo no mar, XP ganho, XP/h e o ritmo dos últimos 10 min, paiol com quanto dura) e o dia até agora (XP, viagens, caça e pesca, ouro, relíquias e tudo que veio, contando o baú atual). Atualiza sozinha a cada leitura.
- ⚖️ **Aba Navios e relíquias**: compare dois navios em qualquer nível (1 a 1.000) e raridade, com os seus bônus; chances da Carta do Astrólogo; zona e taxa-base da planta e da peça de cada lendário; e as 144 relíquias com filtro por efeito, zona e "só as que faltam". Ideia inspirada no [Ajudante de Bordo](https://github.com/FarolDeCobre/ajudante-de-bordo-app), para quem joga pelo app do Windows.
- 👻 **Ilha do Fantasma**: aviso alguns minutos antes (5 por padrão) e quando ela emerge, às 0 h e às 12 h.
- 🧭 **Expedições**: aviso quando a expedição termina (concluída ou falhou), quando a votação abre e quando o grupo da fila fica completo (15 min para aceitar).
- 📅 **Resumo do dia no Telegram** (às 23 h, dá para mudar a hora): XP e níveis ganhos, caça e pesca separados (viagens, horas, XP e ouro de cada), ouro das viagens e o saldo no bolso, melhor viagem, plantas, peças e relíquias, a lista de tudo que veio, obras prontas e quanto falta para o próximo nível (com o tempo de mar no seu ritmo). Botão "Mandar resumo do dia agora" para ver como está.
- ⭐ **Nível**: na aba Situação e no popup, quanto falta de XP para o próximo nível do capitão e do navio.
- 📦 **Relatório de cada viagem**: o que veio (com raridade e quantidade por hora), XP, ouro, gasto de provisões/iscas, o que não coube.
- 🏺 **Modo farm de relíquia** (botão no popup e no painel): conta os Mapas de ilha gastos (pelo estoque do armazém; mapa feito na Cartografia não conta), as viagens e quais relíquias saíram. Ao encerrar, manda o resumo no Telegram.
  Viagens com menos de 5 min não geram relatório, a não ser que saia relíquia (dá para mudar em Telegram → avisos).
- 📊 **Histórico de viagens**: média por zona (XP/h, ouro/h, itens/h), totais por período, exportação em CSV.
- 🧮 **Calculadora de obras**: escolha vários prédios e o nível alvo; ela soma o custo (da wiki) e mostra quanto falta de cada material com base no seu armazém.
  Os tempos já vêm com os seus descontos: Mestre Prumo (Canteiro, −5% por nível acima do 2), Caderno (−2,5% com os peixes de um mar completos) e talentos (medidos numa obra em andamento, ou digitados). Os descontos se multiplicam.

Ela **só lê** dados — não clica nem joga por você.

## Instalar

1. Baixe a extensão: botão verde **Code** → **Download ZIP** (nesta página) e descompacte numa pasta fixa
   (ex.: `Documentos\ajudante-sal-e-polvora`). Não apague essa pasta depois: o Chrome usa ela.
2. Abra `chrome://extensions` no Chrome.
3. Ligue o **Modo do desenvolvedor** (canto superior direito).
4. Clique em **Carregar sem compactação** e escolha a pasta descompactada (a que tem o `manifest.json`).
5. Fixe o ícone **S&P** na barra do Chrome (ícone de quebra-cabeça → alfinete).
6. Abra o jogo em https://salepolvora.com.br/jogar e faça login.

### Atualizar para uma versão nova
Quando sai versão nova, a extensão avisa sozinha (ela confere este repositório a cada 6 h):
o ícone ganha o selo **NEW**, aparece uma faixa no popup e no painel e chega uma mensagem no Telegram.
Baixe o ZIP de novo, substitua os arquivos da mesma pasta e clique no ↻ da extensão em `chrome://extensions`.
Depois dê F5 na aba do jogo. Suas configurações (Telegram, avisos) continuam salvas.

## Ligar o Telegram

1. No Telegram, fale com o **@BotFather** → `/newbot` → escolha nome e usuário → copie o **token**.
2. Mande um "oi" para o seu bot novo.
3. Clique no ícone S&P → **Telegram** → cole o token → **Detectar meu chat** → **Mandar mensagem de teste**.
4. Escolha os avisos que quer e clique em **Salvar**.

## Como funciona / limites

- **Pede o mínimo ao servidor.** Com o jogo aberto, a extensão só aproveita as respostas que o próprio jogo já recebe
  (dados do navio, boss e o websocket do Papagaio): quase nenhum pedido extra.
  Com o jogo fechado: navio a cada 5 min (antes só quando algo marcado vence), boss a cada 2 min, eventos e Chamada a cada 30 min, Expedições a cada 15 a 30 min (2 min na fila)
  — uns 50 pedidos por hora. Para comparar: o próprio jogo aberto pede o boss a cada ~30 s e o chat várias vezes por minuto.
- Deslogado, ela tenta de novo só a cada 30 min.
- O aviso do Papagaio (5 min antes) só funciona com o jogo aberto no Chrome. Com o jogo fechado, a extensão confere o boss a cada 2 min, então o aviso sai até uns 2 a 3 min depois que ele surge.
- **Depois de instalar ou atualizar (↻) a extensão, recarregue a aba do jogo (F5).** O Chrome não liga a extensão em abas que já estavam abertas. O popup mostra "🦜 Papagaio: ✔ escutando" quando está tudo certo.
- PC desligado ou Chrome fechado = sem avisos. Quando voltar, os avisos atrasados (até 12 h) chegam juntos.
- Se o Chrome não mandar o cookie de login em segundo plano, o status mostra "Sessão expirou" mesmo logado.
  Nesse caso deixe uma aba do jogo aberta (pode ficar minimizada).
- Os custos da calculadora vêm da wiki (atualizados uma vez por dia); os tempos são os da wiki com os seus descontos aplicados.

## Depois de mudar algum arquivo

Em `chrome://extensions`, clique no ↻ da extensão e dê F5 na aba do jogo.

## 💛 Apoiar
A extensão é de graça. Se ela te ajuda, dá para apoiar pelo botão **💛 Apoiar** no painel:
- **PIX** (chave aleatória): `446c7438-fbb4-4d83-95dd-54a5960ddbb0`
- **Diamantes no jogo**: mande uma PM para **CloudBr** no Sal & Pólvora.

---
Projeto de fã, sem ligação oficial com o Sal & Pólvora.
