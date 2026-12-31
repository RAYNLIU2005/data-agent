"""Fixed numeric transformations. No commands, expressions or file names from the request."""
from decimal import Decimal
import json
import math
import statistics as st
import sys

try:
    import resource
    resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
    if sys.platform.startswith('linux'):
        resource.setrlimit(resource.RLIMIT_AS, (128 << 20, 128 << 20))
except (ImportError, OSError, ValueError):
    sys.exit(2)


def calculate(data):
    x, y, op = data['x'], data['y'], data['operation']
    n = len(x)
    if op == 'summary':
        return dict(n=n, mean=st.fmean(x), median=st.median(x), minimum=min(x),
                    maximum=max(x), sample_sd=st.stdev(x))
    if op == 'outliers':
        if n < 8:
            return dict(error='NEED_EIGHT_GROUPS')
        q1, _, q3 = st.quantiles(x, n=4, method='inclusive')
        spread = 1.5 * (q3 - q1)
        lo, hi = q1 - spread, q3 + spread
        return dict(n=n, lower=lo, upper=hi, method='inclusive_IQR_1.5',
                    candidate_rows=[i for i, v in enumerate(x) if v < lo or v > hi])
    if op == 'change':
        baseline = [Decimal(str(v)) for v in x]
        current = [Decimal(str(v)) for v in y]
        changes = [new - old for old, new in zip(baseline, current, strict=True)]
        return dict(n=n, baseline_sum=float(sum(baseline)), current_sum=float(sum(current)),
                    net_change=float(sum(changes)), changes=list(map(float, changes)))
    if op == 'correlation':
        lag = data['lag']
        if lag:
            x, y = x[:-lag], y[lag:]
        if len(x) < 5:
            return dict(error='NEED_FIVE_PAIRS')
        if min(x) == max(x) or min(y) == max(y):
            return dict(error='CONSTANT_SERIES')
        coefficient = st.correlation(x, y)
        return dict(n=len(x), pearson_r=coefficient, lag_days=lag,
                    direction='x[t] vs y[t+lag]', causal=False)
    if op == 'trend':
        if n < 8:
            return dict(error='NEED_EIGHT_DAYS')
        def fit(values):
            return st.linear_regression(range(len(values)), values)
        slope, intercept = fit(x)
        # Walk forward over held-out dates. Never use a future value in training.
        holdout = min(14, n // 3)
        errors, naive = [], []
        for i in range(n - holdout, n):
            m, b = fit(x[:i])
            errors.append(abs(m * i + b - x[i]))
            naive.append(abs(x[i-1] - x[i]))
        better = math.fsum(errors) < math.fsum(naive)
        return dict(n=n, slope_per_day=slope, holdout=holdout,
                    trend_mae=st.fmean(errors), persistence_mae=st.fmean(naive),
                    next_day_estimate=slope*n+intercept if better else None,
                    method='OLS vs last observation, rolling one day')
    return dict(error='UNKNOWN_OPERATION')


print(json.dumps(calculate(json.load(sys.stdin)), allow_nan=False))
