from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import ExtraTreesRegressor, GradientBoostingRegressor, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import RandomizedSearchCV, TimeSeriesSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

REQUIRED = ["date", "store_id", "product_id", "unit_price", "promotion", "is_holiday", "units_sold"]
LAGS = (1, 7, 14, 28)
ROLLS = (7, 14, 28)
MODELS = {
    "gradient_boosting": ("Gradient boosting", lambda: GradientBoostingRegressor(n_estimators=50, learning_rate=0.2, random_state=42)),
    "random_forest": ("Random forest", lambda: RandomForestRegressor(n_estimators=50, random_state=42, n_jobs=-1)),
    "extra_trees": ("Extra trees", lambda: ExtraTreesRegressor(n_estimators=50, random_state=42, n_jobs=-1)),
    "linear_regression": ("Linear regression", lambda: LinearRegression()),
}


def demo_data() -> pd.DataFrame:
    rng = np.random.default_rng(27)
    dates = pd.date_range(end=pd.Timestamp.today().normalize(), periods=540, freq="D")
    rows = []
    for si, store in enumerate(["S-01", "S-02", "S-03", "S-04"]):
        for pi, product in enumerate(["P-101", "P-102", "P-103", "P-104", "P-105"]):
            base = 18 + pi * 7 + si * 2
            noise = rng.normal(0, 3.5, len(dates))
            for idx, day in enumerate(dates):
                promo = int(rng.random() < 0.13)
                holiday = int(day.strftime("%m-%d") in {"01-01", "07-04", "12-25"})
                weekly = 4.5 if day.dayofweek in (5, 6) else 0
                annual = 3 * np.sin(2 * np.pi * idx / 365)
                units = max(0, round(base + weekly + annual + promo * base * 0.22 + holiday * 4 + noise[idx]))
                price = round((9.5 + pi * 2.4) * (1.0 - 0.08 * promo), 2)
                rows.append((day, store, product, price, promo, int(day.dayofweek >= 5), holiday, units))
    return pd.DataFrame(rows, columns=["date", "store_id", "product_id", "unit_price", "promotion", "is_weekend", "is_holiday", "units_sold"])


def clean_data(frame: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    data = frame.copy()
    data.columns = [str(c).strip().lower() for c in data.columns]
    if "is_weekend" not in data.columns and "date" in data.columns:
        data["is_weekend"] = pd.to_datetime(data["date"], errors="coerce").dt.dayofweek.ge(5).astype(int)
    missing = [col for col in REQUIRED if col not in data.columns]
    if missing:
        raise ValueError("Missing columns: " + ", ".join(missing))
    source_rows = len(data)
    data = data[REQUIRED + ["is_weekend"]]
    data["date"] = pd.to_datetime(data["date"], errors="coerce")
    for col in ["unit_price", "promotion", "is_holiday", "is_weekend", "units_sold"]:
        data[col] = pd.to_numeric(data[col], errors="coerce")
    data["store_id"] = data["store_id"].astype("string")
    data["product_id"] = data["product_id"].astype("string")
    data = data.dropna(subset=REQUIRED).copy()
    data = data[data["units_sold"] >= 0]
    data["is_weekend"] = data["date"].dt.dayofweek.ge(5).astype(int)
    data = data.sort_values(["store_id", "product_id", "date"]).reset_index(drop=True)
    if data.empty:
        raise ValueError("No valid sales rows remain after cleaning.")
    if data["date"].nunique() < 35:
        raise ValueError("At least 35 different dates are required to build 28-day history features.")
    info = {
        "source_rows": source_rows,
        "valid_rows": len(data),
        "excluded_rows": source_rows - len(data),
        "start_date": data.date.min().strftime("%Y-%m-%d"),
        "end_date": data.date.max().strftime("%Y-%m-%d"),
        "stores": sorted(data.store_id.unique().tolist()),
        "products": sorted(data.product_id.unique().tolist()),
    }
    return data, info


def engineer(data: pd.DataFrame) -> tuple[pd.DataFrame, list[str]]:
    frame = data.copy()
    frame["year"] = frame.date.dt.year
    frame["month"] = frame.date.dt.month
    frame["day"] = frame.date.dt.day
    frame["day_of_week"] = frame.date.dt.dayofweek
    frame["quarter"] = frame.date.dt.quarter
    frame["week_of_year"] = frame.date.dt.isocalendar().week.astype(int)
    frame["is_month_start"] = frame.date.dt.is_month_start.astype(int)
    frame["is_month_end"] = frame.date.dt.is_month_end.astype(int)
    grouped = frame.groupby(["store_id", "product_id"], sort=False).units_sold
    for lag in LAGS:
        frame[f"lag_{lag}"] = grouped.shift(lag)
    for window in ROLLS:
        frame[f"rolling_mean_{window}"] = grouped.transform(lambda values, w=window: values.shift(1).rolling(w, min_periods=w).mean())
    frame["rolling_std_7"] = grouped.transform(lambda values: values.shift(1).rolling(7, min_periods=7).std())
    features = [c for c in frame.columns if c not in {"date", "units_sold"}]
    frame = frame.dropna(subset=[f"lag_{n}" for n in LAGS] + [f"rolling_mean_{n}" for n in ROLLS] + ["rolling_std_7"]).reset_index(drop=True)
    if frame.empty:
        raise ValueError("Each store/product pair needs at least 29 daily observations.")
    return frame, features


def train_and_forecast(data: pd.DataFrame, model_key: str, horizon: int, promotion: int, holidays: list[str]) -> dict:
    tuned_key = "tuned_gradient_boosting"
    if model_key not in MODELS and model_key not in {"auto", tuned_key}:
        raise ValueError("Choose a supported model.")
    if horizon not in (7, 14, 30):
        raise ValueError("Forecast horizon must be 7, 14, or 30 days.")
    engineered, features = engineer(data)
    dates = np.sort(engineered.date.unique())
    if len(dates) < 2:
        raise ValueError("More date history is needed to evaluate a model.")
    cutoff = dates[min(max(int(len(dates) * 0.8), 1), len(dates) - 1)]
    train = engineered[engineered.date < cutoff]
    test = engineered[engineered.date >= cutoff]
    cats = ["store_id", "product_id"]
    nums = [c for c in features if c not in cats]
    candidates = list(MODELS) if model_key == "auto" else [model_key]
    scored = []
    candidate_models = {}
    for candidate in candidates:
        transform = ColumnTransformer([
            ("category", OneHotEncoder(handle_unknown="ignore"), cats),
            ("number", Pipeline([("impute", SimpleImputer(strategy="median")), ("scale", StandardScaler())]), nums),
        ])
        if candidate == tuned_key:
            title = "Tuned gradient boosting"
            base = Pipeline([("preprocess", transform), ("model", GradientBoostingRegressor(random_state=42))])
            parameters = {
                "model__n_estimators": [50, 100, 150, 200],
                "model__learning_rate": [0.01, 0.05, 0.1, 0.2],
                "model__max_depth": [2, 3, 4, 5],
                "model__min_samples_split": [2, 5, 10],
                "model__min_samples_leaf": [1, 2, 4],
                "model__subsample": [0.7, 0.8, 0.9, 1.0],
            }
            ordered_train = train.sort_values("date")
            search = RandomizedSearchCV(
                estimator=base, param_distributions=parameters, n_iter=30,
                scoring="neg_mean_absolute_error", cv=TimeSeriesSplit(n_splits=5),
                random_state=42, n_jobs=-1,
            )
            search.fit(ordered_train[features], ordered_train.units_sold)
            candidate_model = search.best_estimator_
        else:
            title, builder = MODELS[candidate]
            candidate_model = Pipeline([("preprocess", transform), ("model", builder())])
            candidate_model.fit(train[features], train.units_sold)
        candidate_pred = np.maximum(candidate_model.predict(test[features]), 0)
        candidate_models[candidate] = candidate_model
        scored.append({
            "key": candidate,
            "name": title,
            "mae": round(float(mean_absolute_error(test.units_sold, candidate_pred)), 3),
            "rmse": round(float(np.sqrt(mean_squared_error(test.units_sold, candidate_pred))), 3),
            "r2": round(float(r2_score(test.units_sold, candidate_pred)) if len(test) > 1 else 0, 4),
        })
    scored.sort(key=lambda row: row["mae"])
    winner = scored[0]
    model_title = winner["name"]
    metrics = {"mae": winner["mae"], "rmse": winner["rmse"], "r2": winner["r2"], "holdout_start": pd.Timestamp(cutoff).strftime("%Y-%m-%d"), "holdout_rows": int(len(test))}
    model = candidate_models[winner["key"]]
    holdout_pred = np.maximum(model.predict(test[features]), 0)
    validation = test[["date", "store_id", "product_id", "units_sold"]].copy()
    validation["predicted_units"] = holdout_pred
    model.fit(engineered[features], engineered.units_sold)

    histories = {}
    for key, group in data.sort_values("date").groupby(["store_id", "product_id"], sort=False):
        histories[key] = {"sales": group.units_sold.astype(float).tolist(), "price": float(group.unit_price.iloc[-1])}
    forecast_rows = []
    start = data.date.max() + pd.Timedelta(days=1)
    for day in pd.date_range(start, periods=horizon, freq="D"):
        for (store, product), hist in histories.items():
            sales = hist["sales"]
            if len(sales) < 28:
                continue
            features_row = {
                "store_id": store, "product_id": product, "unit_price": hist["price"],
                "promotion": int(promotion), "is_weekend": int(day.dayofweek >= 5),
                "is_holiday": int(day.strftime("%Y-%m-%d") in set(holidays)),
                "year": day.year, "month": day.month, "day": day.day,
                "day_of_week": day.dayofweek, "quarter": day.quarter,
                "week_of_year": int(day.isocalendar().week),
                "is_month_start": int(day.is_month_start), "is_month_end": int(day.is_month_end),
                "lag_1": sales[-1], "lag_7": sales[-7], "lag_14": sales[-14], "lag_28": sales[-28],
                "rolling_mean_7": float(np.mean(sales[-7:])),
                "rolling_mean_14": float(np.mean(sales[-14:])),
                "rolling_mean_28": float(np.mean(sales[-28:])),
                "rolling_std_7": float(np.std(sales[-7:], ddof=1)),
            }
            row = pd.DataFrame([features_row], columns=features)
            prediction = max(0.0, float(model.predict(row)[0]))
            sales.append(prediction)
            forecast_rows.append({"date": day.strftime("%Y-%m-%d"), "store_id": store, "product_id": product, "predicted_units": round(prediction, 2)})
    forecast = pd.DataFrame(forecast_rows)
    if forecast.empty:
        raise ValueError("No forecasts could be created. Check that each store/product pair has at least 28 history rows.")
    return {
        "model": model_title,
        "horizon": horizon,
        "metrics": metrics,
        "comparison": scored,
        "forecast": forecast,
        "validation": validation,
        "fitted_at": pd.Timestamp.now().isoformat(timespec="seconds"),
    }


def summary(data: pd.DataFrame, info: dict) -> dict:
    daily = data.groupby("date").units_sold.sum().sort_index()
    trend = [{"date": d.strftime("%Y-%m-%d"), "units": round(float(v), 2)} for d, v in daily.items()]
    product = data.groupby("product_id").units_sold.sum().sort_values(ascending=False).head(8)
    stores = data.groupby("store_id").units_sold.sum().sort_values(ascending=False)
    weekday = data.assign(weekday=data.date.dt.day_name()).groupby("weekday").units_sold.mean()
    weekday_order = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    promo = data.groupby("promotion").units_sold.mean()
    lift = None
    if 0 in promo.index and 1 in promo.index and promo.loc[0] != 0:
        lift = round((float(promo.loc[1] / promo.loc[0]) - 1) * 100, 1)
    return {
        "info": info,
        "total_units": round(float(data.units_sold.sum()), 2),
        "average_daily_units": round(float(daily.mean()), 2),
        "pair_count": int(data.groupby(["store_id", "product_id"]).ngroups),
        "promotion_lift_pct": lift,
        "trend": trend,
        "top_products": [{"label": k, "value": round(float(v), 2)} for k, v in product.items()],
        "stores": [{"label": k, "value": round(float(v), 2)} for k, v in stores.items()],
        "weekdays": [{"label": day, "value": round(float(weekday[day]), 2)} for day in weekday_order if day in weekday.index],
    }


def records(data: pd.DataFrame, store: str | None, product: str | None, start: str | None, end: str | None, limit: int = 300) -> list[dict]:
    frame = data
    if store:
        frame = frame[frame.store_id == store]
    if product:
        frame = frame[frame.product_id == product]
    if start:
        frame = frame[frame.date >= pd.Timestamp(start)]
    if end:
        frame = frame[frame.date <= pd.Timestamp(end)]
    cols = ["date", "store_id", "product_id", "unit_price", "promotion", "is_weekend", "is_holiday", "units_sold"]
    return frame.sort_values("date", ascending=False)[cols].head(min(limit, 1000)).assign(date=lambda x: x.date.dt.strftime("%Y-%m-%d")).to_dict(orient="records")


def as_csv(frame: pd.DataFrame) -> bytes:
    return frame.to_csv(index=False).encode("utf-8")
