CREATE TABLE IF NOT EXISTS unregistered_loans (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  area ENUM('taller','valvulas') NOT NULL,
  material_name VARCHAR(255) NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  borrower_id BIGINT UNSIGNED NULL,
  guest_name VARCHAR(160) NULL,
  loaned_by BIGINT UNSIGNED NOT NULL,
  received_by BIGINT UNSIGNED NULL,
  loaned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  due_at DATETIME NULL,
  returned_at DATETIME NULL,
  notes VARCHAR(255) NULL,
  return_condition VARCHAR(255) NULL,
  request_id CHAR(36) NOT NULL UNIQUE,
  INDEX (area,returned_at,id),
  INDEX (area,material_name),
  FOREIGN KEY (borrower_id) REFERENCES users(id),
  FOREIGN KEY (loaned_by) REFERENCES users(id),
  FOREIGN KEY (received_by) REFERENCES users(id),
  CHECK (quantity > 0),
  CHECK ((borrower_id IS NOT NULL AND guest_name IS NULL) OR
         (borrower_id IS NULL AND NULLIF(TRIM(guest_name),'') IS NOT NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS unregistered_material_catalog (
  area ENUM('taller','valvulas') NOT NULL,
  material_name VARCHAR(255) NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (area,material_name),
  FOREIGN KEY (product_id) REFERENCES products(id)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
