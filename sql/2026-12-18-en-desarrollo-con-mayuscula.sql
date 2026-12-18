-- «En desarrollo» pasa a guardarse con mayúscula, igual que lo envía Redmine en los eventos del catálogo.
-- Se corre una vez al desplegar esta versión: las filas viejas en minúscula dejarían de verse con su color
-- en la matriz y de contarse en el gráfico de estados. Es idempotente: una segunda corrida no cambia nada.
UPDATE cliente_funcionalidad
SET estado_comercial = 'En desarrollo'
WHERE estado_comercial = 'en desarrollo';
