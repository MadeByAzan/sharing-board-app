import json
from statistics import mean


def load(path):
    with open(path) as f:
        return json.load(f)


def summary(days):
    temps = [d["high"] for d in days]
    return {
        "warmest": max(temps),
        "coldest": min(temps),
        "average": round(mean(temps), 1),
    }


if __name__ == "__main__":
    days = load("forecast.json")
    print(summary(days))
