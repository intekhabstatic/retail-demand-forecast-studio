# Meridian · Retail Demand Forecast Studio

A retail sales dashboard and demand forecasting app built around the original Jupyter notebook. The notebook-derived forecasting workflow runs in a FastAPI backend and is connected to a responsive frontend.

## Live app

- **Dashboard:** <https://retail-demand-forecast-studio.onrender.com/>
- **API health:** <https://retail-demand-forecast-studio.onrender.com/api/health>
- **Interactive API docs:** <https://retail-demand-forecast-studio.onrender.com/api/docs>
- **GitHub repository:** <https://github.com/intekhabstatic/retail-demand-forecast-studio>

The app is hosted as a free Render web service. Free services can spin down after inactivity, so the first request after a quiet period may take about 50 seconds or more to respond. The app's sample data, uploaded CSV, and latest forecast are stored in memory and reset whenever the service restarts; uploads are not persisted between restarts.

## Features

- Sales overview with demand trends and store, product, weekday, and promotion summaries.
- Sales explorer with filters for examining records.
- Forecast setup for a 7, 14, or 30 day horizon, model choice, promotions, and holidays.
- Automatic model comparison using historical holdout data, plus optional tuned Gradient Boosting.
- Store and product stock plan ranked by forecast demand, with search, store filter, and CSV export.
- Daily demand outlook, validation details, dark mode, and CSV downloads.
- CSV upload for analyzing your own retail sales data.

Forecast quantities estimate sales demand. The app does not connect to live inventory or calculate a final purchase order.

## Run locally on Windows

Install Python 3.10 or newer, then double-click `run_app.bat`. It creates a virtual environment, installs dependencies, starts FastAPI, and opens the local frontend.

To run it manually from PowerShell in the project folder:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000/> for the app and <http://127.0.0.1:8000/api/docs> for the local API documentation. Run one server process so the in-memory dataset and forecast stay together.

## Deploy or update on Render

The live Render service is connected to this GitHub repository and uses the root [`render.yaml`](render.yaml) Blueprint. It installs packages from `requirements.txt`, starts Uvicorn on Render's assigned `PORT`, and checks `/api/health`. New commits pushed to `main` are used for subsequent deployments.

To recreate the service in another Render workspace, choose **New + → Blueprint**, connect this repository, select the `main` branch, and apply the Blueprint.

## Sales CSV format

CSV files must include these columns:

`date`, `store_id`, `product_id`, `unit_price`, `promotion`, `is_holiday`, and `units_sold`.

`is_weekend` is derived from `date` when it is not provided. Each store/product series needs at least 29 daily rows. Uploads are limited to 25 MB and are held in the running process's memory.

## Forecasting workflow

The backend follows the notebook's retail data columns and store/product grouping. It builds calendar features, 1/7/14/28 day lags, prior-period rolling averages and standard deviation, and uses a chronological 80/20 holdout for MAE, RMSE, and R² evaluation. Automatic selection compares Linear Regression, Random Forest, Extra Trees, and Gradient Boosting, then selects the model with the lowest average absolute error. The optional tuned Gradient Boosting model uses randomized search with time-series cross-validation. Future prices use the most recently recorded price; promotion and holiday assumptions can be set in the frontend.

## Project structure

- `notebooks/Github1(5)_updated.ipynb` — the core notebook, included unchanged as a project copy. The original file in OneDrive is untouched.
- `backend/forecasting.py` — notebook-derived data cleaning, feature engineering, model evaluation, and recursive forecasts.
- `backend/main.py` — FastAPI routes and frontend hosting.
- `frontend/index.html` — app layout and workspaces.
- `frontend/assets/styles.css` — responsive styles and themes.
- `frontend/assets/app.js` — frontend behavior and API connection.
- `render.yaml` — Render Blueprint for the hosted service.
- `requirements.txt` — Python dependencies.

## API routes

- `GET /api/health`
- `GET /api/dashboard/summary`
- `GET /api/data/records`
- `POST /api/data/upload`
- `POST /api/data/demo`
- `POST /api/forecast`
- `GET /api/forecast/download/daily`
- `GET /api/forecast/download/summary`
- `GET /api/forecast/download/validation`
