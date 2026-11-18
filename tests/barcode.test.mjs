import test from "node:test";
import assert from "node:assert/strict";
import lib from "@zxing/library";
const {
  QRCodeWriter,
  DataMatrixWriter,
  BarcodeFormat,
  RGBLuminanceSource,
  BinaryBitmap,
  HybridBinarizer,
  MultiFormatReader,
} = lib;
for (const [writer, format, text] of [
  [new QRCodeWriter(), BarcodeFormat.QR_CODE, "QR-0000123"],
  [new DataMatrixWriter(), BarcodeFormat.DATA_MATRIX, "DM-0000123"],
]) {
  test(`offline decoder reads ${text} without changing leading zeros`, () => {
    const matrix = writer.encode(text, format, 0, 0, new Map()),
      w = matrix.getWidth() * 8 + 40,
      h = matrix.getHeight() * 8 + 40,
      pixels = new Uint8ClampedArray(w * h).fill(255);
    for (let y = 0; y < matrix.getHeight(); y++)
      for (let x = 0; x < matrix.getWidth(); x++)
        for (let dy = 0; dy < 8; dy++)
          for (let dx = 0; dx < 8; dx++)
            pixels[(y * 8 + dy + 20) * w + x * 8 + dx + 20] = matrix.get(x, y)
              ? 0
              : 255;
    const result = new MultiFormatReader().decode(
      new BinaryBitmap(
        new HybridBinarizer(new RGBLuminanceSource(pixels, w, h)),
      ),
    );
    assert.equal(result.getText(), text);
  });
}
