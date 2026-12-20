# vendor/asr 第三方组件与模型来源

本目录是鲸译「内置 Whisper ASR」的离线运行时与模型文件，全部随扩展打包，不在运行时访问任何 CDN 或第三方接口。

| 组件 | 版本 / 来源 | 用途 | 许可 |
| --- | --- | --- | --- |
| `transformers.min.js` | `@huggingface/transformers@3.8.1`（npm），浏览器 ESM 构建，内含 `@huggingface/jinja@0.5.3`、`onnxruntime-web@1.22.0-dev.20250409-89f8206ba4` 等依赖 | 加载本地 Whisper 模型、音频特征提取、分词与生成 | Apache-2.0（见 `licenses/LICENSE-transformers.js.txt`）；内含的 ONNX Runtime 为 MIT；Jinja 为 MIT |
| `ort-wasm-simd-threaded.jsep.wasm` / `.mjs` | 同 `@huggingface/transformers@3.8.1` 的 `dist/`（来源 `onnxruntime-web`） | ONNX Runtime Web WASM 推理后端（CPU，单线程） | MIT（见 `licenses/LICENSE-onnxruntime.txt`） |
| `models/whisper-base/` | Hugging Face `onnx-community/whisper-base`（由 `openai/whisper-base` 转换并做 q8 量化；文件：`onnx/encoder_model_quantized.onnx`、`onnx/decoder_model_merged_quantized.onnx`、config/tokenizer 等） | 多语言语音识别模型（Whisper Base，约 74M 参数，q8 量化约 77 MB） | OpenAI Whisper 为 MIT（见 `licenses/LICENSE-openai-whisper.txt`）；ONNX 社区转换仓库标注 Apache-2.0 |
| `samples/sample-en.wav`、`samples/sample-zh.wav` | 鲸译测试音频（Windows SAPI 合成，16 kHz 单声道 16-bit PCM） | 设置页「测试内置 ASR」与自动化测试 | 本项目自有测试素材 |

模型文件与转换来源：

- https://huggingface.co/onnx-community/whisper-base
- https://huggingface.co/openai/whisper-base
- https://www.npmjs.com/package/@huggingface/transformers/v/3.8.1
- https://github.com/huggingface/transformers.js
- https://github.com/microsoft/onnxruntime
- https://github.com/openai/whisper

> 模型权重按原许可随扩展离线分发；如将本扩展用于商业分发，请自行复核各上游许可证与使用条款。运行时不访问 Hugging Face Hub，`env.allowRemoteModels = false`。
