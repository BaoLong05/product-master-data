# OCR model

`vie.traineddata.gz` is the Vietnamese model from [tesseract-ocr/tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast)
(Apache License 2.0), gzipped. It is served to the browser as `/ocr/lang/vie.traineddata.gz`
(see `ocrAssets()` in `vite.config.ts`). On the order sheets it reads "-" and "_" in item names
better than the larger models published for tesseract.js.
