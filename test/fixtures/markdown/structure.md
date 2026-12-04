# Heading 1
## Heading 2
### Heading 3
#### Heading 4
##### Heading 5
###### Heading 6

The pool limit is documented in the handbook[^1] and was changed in the deploy[^deploy].

- [x] Cap the pool size
- [ ] Add the connection alert
- [ ] Rehearse failover

1) First step with a fence inside the item:

   ```ts
   const limit: number = Math.min(requested, 20);
   ```

2) Second step
   - nested bullet
   - another one with `code`
     1. deeper ordered item
3) Third step

> A quote from the runbook:
> **Never** raise the pool without checking `max_connections`.
>
> > Nested quote.

---

[^1]: architecture-handbook.md, section "Database limits".
[^deploy]: Deploy `v2.31.0` at 14:02.
