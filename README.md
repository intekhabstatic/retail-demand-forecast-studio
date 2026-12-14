# Meridian · Retail demand studio

This project puts the notebook at its center and wraps its retail demand forecasting workflow in a polished web frontend and a FastAPI backend. The source notebook is preserved in `notebooks/Github1(5)_updated.ipynb`; it is a copy of the file you provided. Your original file in OneDrive is unchanged.

## Start the app

On Windows, install Python 3.10 or newer, then double-click `run_app.bat`. It creates a local virtual environment, installs the packages, starts the API, and opens the frontend at <http://127.0.0.1:8000>.

To start it manually from PowerShell in this folder:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000> for the frontend. FastAPI's interactive API documentation is at <http://127.0.0.1:8000/api/docs>.

## Deploy on Render

The repository includes a `render.yaml` Blueprint for a free Python web service. In Render, choose **New + → Blueprint**, connect `intekhabstatic/retail-demand-forecast-studio`, and apply the Blueprint. Render installs `requirements.txt`, starts FastAPI on its assigned port, and checks `/api/health`. The frontend and API are served by the same service. Uploaded CSV data and forecasts live in memory and reset when the service restarts.

## Project layout

- `notebooks/Github1(5)_updated.ipynb` — the core source notebook, included unchanged.
- `backend/forecasting.py` — notebook-derived cleaning, calendar and lag feature engineering, model comparison, evaluation, and recursive forecasting.
- `backend/main.py` — FastAPI routes for the dashboard, CSV upload, records, forecasting, and downloads.
- `frontend/index.html` — app layout and all three workspaces.
- `frontend/assets/styles.css` — responsive visual design.
- `frontend/assets/app.js` — frontend behavior and same-origin API connection.

## Workflow carried over from the notebook

The backend follows the notebook's retail data columns, store/product grouping, calendar features, 1/7/14/28-day lags, prior-period rolling averages and standard deviation, chronological 80/20 holdout, MAE/RMSE/R² scoring, lowest-MAE selection, and recursive 7/14/30-day forecasting. It compares Linear Regression, Random Forest, Extra Trees, and Gradient Boosting when the automatic model option is selected. The optional tuned gradient boosting choice uses the notebook's randomized search parameter space with time-series cross-validation. Future prices stay at the latest observed price, while promotion and holiday assumptions can be set in the frontend.

## Data

The app opens with a generated sample dataset so you can see the full dashboard immediately. Use **Upload sales data** to load your own CSV. Required columns are `date`, `store_id`, `product_id`, `unit_price`, `promotion`, `is_holiday`, and `units_sold`. `is_weekend` is derived from the date when absent. Each store/product series needs at least 29 daily rows. Uploaded data is held in the running backend's memory and is cleared when the server stops.

## API routes

- `GET /api/health`
- `GET /api/dashboard/summary`
- `GET /api/data/records`
- `POST /api/data/upload`
- `POST /api/data/demo`
- `POST /api/forecast`
- `GET /api/forecast/download/daily`, `/summary`, or `/validation`

This is a local single-user development app. Run one server process so its in-memory dataset and latest forecast remain consistent.
