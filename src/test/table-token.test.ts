import { describe, expect, it } from "vitest";
import { isValidTableToken } from "@/lib/table-token";

describe("QR Code de mesa", () => {
  it("aceita tokens públicos cadastrados com hífens", () => {
    expect(isValidTableToken("mesa-exemplo-token-publico-01")).toBe(true);
  });
  it("aceita tokens aleatórios hexadecimais", () => {
    expect(isValidTableToken("a1".repeat(32))).toBe(true);
  });
  it("aceita caracteres seguros de URL sem alterar maiúsculas", () => {
    expect(isValidTableToken("AbCdEfGh_12345678-z")).toBe(true);
  });
  it.each(["", "curto", "a".repeat(129), "token/fora-da-rota", "token com espacos", "token-publico-01?x", "token-publico-valido\n", null, undefined])("rejeita formato inválido: %s", (value) => {
    expect(isValidTableToken(value)).toBe(false);
  });
});
