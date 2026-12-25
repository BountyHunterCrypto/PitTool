FROM python:3.12-slim

WORKDIR /app
COPY . .
ENV PYTHONUNBUFFERED=1
EXPOSE 7860

# Full PitTool server (all features: item tracking DB, local cache, global search,
# Hypixel key support, skin provider chain). On Hugging Face Spaces, port 7860 is exposed.
CMD ["python", "server.py", "--host", "0.0.0.0", "--port", "7860"]
