# Run from this folder on the Windows machine (rundot must be logged in: rundot login).
# One multi-view (Hunyuan) generation per piece. Output GLBs land in ./out
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path out | Out-Null
$pieces = "1-helmet","2-torso","3-upperarm","4-forearm","5-thigh","6-shin"
foreach ($p in $pieces) {
  rundot game generate-3d `
    --provider hunyuan3d-v3.1-pro `
    --image-url  "./$p/front.png" `
    --back-image-url   "./$p/back.png" `
    --left-image-url   "./$p/left.png" `
    --right-image-url  "./$p/right.png" `
    --top-image-url    "./$p/top.png" `
    --bottom-image-url "./$p/bottom.png" `
    --quality standard `
    --out "out/$p.glb" --force
}
