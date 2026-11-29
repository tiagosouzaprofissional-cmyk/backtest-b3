"""Coleta histórico diário ajustado da B3 via yfinance e grava JSONs compactos em data/."""

from __future__ import annotations

import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path

import yfinance as yf

BASE_DIR = Path(__file__).resolve().parent.parent
TICKERS_FILE = BASE_DIR / "scripts" / "tickers.json"
DATA_DIR = BASE_DIR / "data"
START_DATE = "2015-01-01"


def normalize_history_df(df) -> list[list]:
    """Converte DataFrame OHLCV do yfinance em array compacto [data, o, h, l, c, v]."""
    if df is None or df.empty:
        return []

    required = ["Open", "High", "Low", "Close", "Volume"]
    if any(col not in df.columns for col in required):
        return []

    candles: list[list] = []
    for idx, row in df.iterrows():
        o = float(row["Open"])
        h = float(row["High"])
        l = float(row["Low"])
        c = float(row["Close"])
        v_raw = row["Volume"]
        v = 0 if (v_raw is None or (isinstance(v_raw, float) and math.isnan(v_raw))) else int(v_raw)

        if any(math.isnan(x) or math.isinf(x) or x <= 0 for x in (o, h, l, c)):
            continue

        date_str = idx.strftime("%Y-%m-%d")
        candles.append([date_str, round(o, 4), round(h, 4), round(l, 4), round(c, 4), max(0, v)])

    # Garantir ordem cronológica estrita e sem datas duplicadas
    dedup: dict[str, list] = {}
    for item in candles:
        dedup[item[0]] = item
    return [dedup[k] for k in sorted(dedup.keys())]


def fetch_symbol(symbol: str, start_date: str = START_DATE) -> list[list]:
    """Baixa histórico diário ajustado para proventos e desdobramentos."""
    ticker_obj = yf.Ticker(symbol)
    df = ticker_obj.history(start=start_date, interval="1d", auto_adjust=True)
    return normalize_history_df(df)


def main() -> int:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with TICKERS_FILE.open("r", encoding="utf-8") as fh:
        config = json.load(fh)

    updated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    catalog = []
    failures = []

    for entry in config:
        symbol = entry["symbol"]
        ticker = entry["ticker"]
        try:
            candles = fetch_symbol(symbol)
            if len(candles) < 30:
                print(f"[AVISO] {ticker}: histórico insuficiente ({len(candles)} pregões).", file=sys.stderr)
                failures.append(ticker)
                continue

            payload = {
                "ticker": ticker,
                "symbol": symbol,
                "name": entry.get("name", ticker),
                "type": entry.get("type", "Ação"),
                "updatedAt": updated_at,
                "candles": candles,
            }
            out_path = DATA_DIR / f"{ticker}.json"
            out_path.write_text(
                json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            catalog.append({
                "ticker": ticker,
                "name": entry.get("name", ticker),
                "type": entry.get("type", "Ação"),
                "firstDate": candles[0][0],
                "lastDate": candles[-1][0],
                "count": len(candles),
            })
            print(f"[OK] {ticker}: {len(candles)} pregões ({candles[0][0]} -> {candles[-1][0]})")
        except Exception as exc:
            print(f"[ERRO] {ticker} ({symbol}): {exc}", file=sys.stderr)
            failures.append(ticker)

    if not catalog:
        print("Nenhum ativo pôde ser atualizado; mantendo índice anterior.", file=sys.stderr)
        return 1

    # Remove arquivo de demonstração quando houver dados reais
    demo_file = DATA_DIR / "DEMO_B3.json"
    if demo_file.exists():
        demo_file.unlink()

    index_payload = {
        "updatedAt": updated_at,
        "isDemo": False,
        "tickers": catalog,
    }
    (DATA_DIR / "index.json").write_text(
        json.dumps(index_payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    if failures:
        print(f"Concluído com avisos. Falharam: {', '.join(failures)}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
