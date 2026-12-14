from __future__ import annotations

from io import BytesIO
from pathlib import Path

import pandas as pd
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from forecasting import as_csv, clean_data, demo_data, records, summary, train_and_forecast

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
app = FastAPI(title="Meridian Retail Demand API", version="1.0.0", docs_url="/api/docs", redoc_url=None)
app.mount("/assets", StaticFiles(directory=FRONTEND / "assets"), name="assets")

sales_data, data_info = clean_data(demo_data())
dataset_name = "Sample data"
current_forecast: dict | None = None


class ForecastRequest(BaseModel):
    model: str = Field(default="gradient_boosting")
    horizon: int = Field(default=30)
    promotion: int = Field(default=0, ge=0, le=1)
    holidays: list[str] = Field(default_factory=list)


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(FRONTEND / "index.html")


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "Meridian Retail Demand API"}


@app.get("/api/dashboard/summary")
def dashboard_summary():
    result = summary(sales_data, data_info)
    result["dataset_name"] = dataset_name
    return result


@app.get("/api/data/records")
def get_records(store: str | None = None, product: str | None = None,
                start: str | None = None, end: str | None = None,
                limit: int = Query(default=300, ge=1, le=1000)):
    try:
        return {"records": records(sales_data, store, product, start, end, limit)}
    except (ValueError, TypeError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/data/upload")
async def upload_data(file: UploadFile = File(...)):
    global sales_data, data_info, dataset_name, current_forecast
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(400, "Choose a CSV file.")
    content = await file.read()
    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(413, "CSV files must be smaller than 25 MB.")
    try:
        loaded = pd.read_csv(BytesIO(content))
        cleaned, info = clean_data(loaded)
    except (ValueError, pd.errors.ParserError, UnicodeDecodeError) as exc:
        raise HTTPException(400, str(exc)) from exc
    sales_data = cleaned
    data_info = info
    dataset_name = file.filename
    current_forecast = None
    return {"message": "Sales data loaded.", "dataset_name": dataset_name, "info": data_info}


@app.post("/api/data/demo")
def load_demo():
    global sales_data, data_info, dataset_name, current_forecast
    sales_data, data_info = clean_data(demo_data())
    dataset_name = "Sample data"
    current_forecast = None
    return {"message": "Sample data loaded.", "info": data_info}


@app.post("/api/forecast")
def create_forecast(request: ForecastRequest):
    global current_forecast
    try:
        result = train_and_forecast(sales_data, request.model, request.horizon, request.promotion, request.holidays)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    current_forecast = result
    forecast = result["forecast"]
    summary_frame = forecast.groupby(["store_id", "product_id"], as_index=False).predicted_units.sum().sort_values("predicted_units", ascending=False)
    daily = forecast.groupby("date", as_index=False).predicted_units.sum()
    return {
        "model": result["model"],
        "horizon": result["horizon"],
        "metrics": result["metrics"],
        "comparison": result["comparison"],
        "total_units": round(float(forecast.predicted_units.sum()), 2),
        "average_daily_units": round(float(daily.predicted_units.mean()), 2),
        "forecast": forecast.to_dict(orient="records"),
        "daily": daily.to_dict(orient="records"),
        "summary": summary_frame.to_dict(orient="records"),
        "validation": result["validation"].tail(500).assign(date=lambda x: x.date.dt.strftime("%Y-%m-%d")).to_dict(orient="records"),
        "fitted_at": result["fitted_at"],
    }


@app.get("/api/forecast/download/{kind}")
def download_forecast(kind: str):
    if current_forecast is None:
        raise HTTPException(404, "Create a forecast before downloading results.")
    forecast = current_forecast["forecast"]
    if kind == "daily":
        frame, name = forecast, f"retail_forecast_daily_{current_forecast['horizon']}d.csv"
    elif kind == "summary":
        frame = forecast.groupby(["store_id", "product_id"], as_index=False).predicted_units.sum().sort_values("predicted_units", ascending=False)
        name = f"retail_forecast_summary_{current_forecast['horizon']}d.csv"
    elif kind == "validation":
        frame = current_forecast["validation"]
        name = "retail_model_holdout_validation.csv"
    else:
        raise HTTPException(404, "Unknown download type.")
    return StreamingResponse(iter([as_csv(frame)]), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.get("/api/forecast/latest")
def latest_forecast():
    if current_forecast is None:
        return {"forecast": None}
    forecast = current_forecast["forecast"]
    return {"forecast": forecast.to_dict(orient="records"), "metrics": current_forecast["metrics"], "model": current_forecast["model"], "horizon": current_forecast["horizon"]}
