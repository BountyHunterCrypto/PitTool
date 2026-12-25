FROM python:3.12-slim

WORKDIR /app
COPY . .
ENV PYTHONUNBUFFERED=1
ENV PORT=7860
EXPOSE 7860

# Full PitTool server (all features: item tracking DB, local cache, global search,
# Hypixel key support, skin provider chain). Honours $PORT so it works on Render,
# Railway, Hugging Face Spaces (paid Docker) and any container host.
CMD ["sh", "-c", "python server.py --host 0.0.0.0 --port ${PORT:-7860}"]
