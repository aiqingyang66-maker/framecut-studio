// Embedded so the same worker is available in the source app and Windows portable build.
export const maskImageWorker = String.raw`
import sys
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageChops, ImageOps

source, model, output = sys.argv[1:]
with Image.open(source) as image:
    if image.width * image.height > 50_000_000:
        raise ValueError("Source image exceeds 50 megapixels")
    original = ImageOps.exif_transpose(image).convert("RGBA")

rgb = original.convert("RGB").resize((320, 320), Image.Resampling.LANCZOS)
pixels = np.asarray(rgb, dtype=np.float32)
pixels /= max(float(pixels.max()), 1.0)
mean = np.asarray([0.485, 0.456, 0.406], dtype=np.float32)
std = np.asarray([0.229, 0.224, 0.225], dtype=np.float32)
tensor = np.ascontiguousarray(((pixels - mean) / std).transpose(2, 0, 1)[None])

options = ort.SessionOptions()
options.intra_op_num_threads = 2
options.inter_op_num_threads = 1
session = ort.InferenceSession(model, sess_options=options, providers=["CPUExecutionProvider"])
output_name = session.get_outputs()[0].name
prediction = np.squeeze(session.run([output_name], {session.get_inputs()[0].name: tensor})[0])
if prediction.shape != (320, 320) or not np.all(np.isfinite(prediction)):
    raise ValueError("Invalid U2-Net prediction")

matte = Image.fromarray(np.round(np.clip(prediction, 0, 1) * 255).astype(np.uint8))
matte = matte.resize(original.size, Image.Resampling.LANCZOS)
original.putalpha(ImageChops.multiply(original.getchannel("A"), matte))
original.save(output, "PNG")
`
