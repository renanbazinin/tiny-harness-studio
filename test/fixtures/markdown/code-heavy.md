Three ways to cap the pool:

```tsx
export function PoolLimit({ max }: { max: number }) {
  return <span className="limit">{Math.min(max, 20)}</span>;
}
```

```py
def cap(requested: int) -> int:
    return min(requested, 20)
```

~~~sh
helm upgrade api ./chart --set pool.max=20
~~~

````markdown
```json
{"pool": {"max": 20}}
```
````

```diff
- max_pool_size: 200
+ max_pool_size: 20
```

```
plain fence without a language
```

```
unknown-but-harmless
```

Inline: `SELECT count(*) FROM pg_stat_activity;` and ``a `tick` inside``.
