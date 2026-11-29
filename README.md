# Backtest B3

Simulador web estático para backtest diário de ações, ETFs e FIIs da B3, com atualização automatizada de cotações ajustadas via Python (`yfinance`) e GitHub Actions.

## Estratégia incluída

- **Entrada (long-only):** fechamento acima do maior fechamento dos últimos `N` candles (padrão 20) e acima da EMA de tendência (padrão 200), com o *Circuit Breaker* inativo.
- **Dimensionamento:** risco por ATR (padrão 1% do capital por ATR, limitado a 100%) ou 100% fixo.
- **Saída (o que ocorrer primeiro):** fechamento igual ou abaixo do menor fechamento dos últimos `M` candles (padrão 10), queda percentual configurável abaixo do maior fechamento desde a entrada (*Trailing Stop*, padrão 8%) ou disparo do *Circuit Breaker* (queda de 15% a partir do topo do patrimônio).
- **Rearme do Circuit Breaker:** retoma entradas apenas depois que o preço fechar abaixo da EMA e voltar a fechar acima dela.

## Como ativar no GitHub

1. Envie todos os arquivos deste pacote para a raiz do repositório `backtest-b3`.
2. Em **Settings > Actions > General > Workflow permissions**, marque **Read and write permissions** e salve.
3. Abra a aba **Actions**, selecione **Atualizar dados B3** e clique em **Run workflow** para baixar o histórico real (a série `DEMO_B3` será removida automaticamente).
4. Em **Settings > Pages**, escolha **Deploy from a branch**, selecione `main` e pasta `/ (root)`.

## Como adicionar mais ativos

Edite `scripts/tickers.json` incluindo novos papéis com o sufixo `.SA` (ex.: `ITSA4.SA`) e rode novamente o workflow **Atualizar dados B3**.
