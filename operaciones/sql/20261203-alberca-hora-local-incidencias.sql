-- Control de alberca (/alberca):
-- 1) La bitácora del día usa la hora de Tulum (America/Cancun); antes usaba el día UTC y se reiniciaba a las 19:00.
-- 2) Incidencias filtradas por condominio del usuario de alberca.
-- 3) Se crea vig_actualizar_incidencia, que la página ya llamaba y no existía.
-- (Aplicado en producción el 2026-12-03 vía execute_sql; ver definición vigente en la base.)

-- 2026-12-03 (rediseño /alberca): inicio con "Registrar visita" y "Buscar depa".
-- Nuevas funciones: vig_auth (interna), vig_catalogo (edificios/deptos con meses vencidos),
-- vig_unidad (propietario, correo, teléfono, rentero activo, chip), vig_registrar_visita
-- (tipo residente/rentero, nombre, personas, chip; guarda el chip del depto si no tenía).
-- accesos_alberca.tipo_visitante; vig_tablero devuelve tipo_visitante y "dentro" cuenta personas.

-- 2026-12-04: vig_registrar_visita(… p_email, p_telefono): correo y celular editables.
-- Residente → actualiza residentes.email/telefono (marca contacto_verificado_por='alberca:<usuario>').
-- Rentero → actualiza el rentero activo o lo da de alta en inquilinos (y marca el depa como rentando).
-- Nunca borra un dato existente si el campo se deja vacío.
