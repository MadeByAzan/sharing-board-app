SELECT c.name,
       COUNT(o.id) AS orders,
       SUM(o.total) AS spent
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE o.created_at >= DATE('now', '-30 days')
GROUP BY c.id
ORDER BY spent DESC
LIMIT 10;
