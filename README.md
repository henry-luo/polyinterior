# Polyinterior

[**Open the 3D library**](https://henry-luo.github.io/polyinterior/) · [Download the collection](https://github.com/henry-luo/polyinterior/releases/latest) · [MIT license](LICENSE)

Explore 1,001 interior objects in 101 categories, from furniture and lighting to musical instruments and writing tools. Each has three levels of detail and a physical scale in metres. 66 objects include an animation.

[![Chesterfield sofa](previews/chesterfield.webp)](https://henry-luo.github.io/polyinterior/#chesterfield) [![Horn gramophone](previews/gramophone.webp)](https://henry-luo.github.io/polyinterior/#gramophone)
[![Mushroom lamp](previews/mushroom.webp)](https://henry-luo.github.io/polyinterior/#mushroom) [![Chinese ginger jar](previews/ginger.webp)](https://henry-luo.github.io/polyinterior/#ginger)

## Coming Soon

Our first batch included 1,000 objects. We’ve added an [animated wristwatch](https://henry-luo.github.io/polyinterior/#dress-watch) as model #1,001. We’ll release the next batch of 1,000 objects soon.

## Find a model

Search by name, category, ID, or catalog number such as `#0453`. The opening grid features a selection from across the collection. Use the sort menu to switch to catalog order. The play filter shows animated models. Bookmarks stay in the current browser.

Drag to orbit, scroll or pinch to zoom, and right-drag or use two fingers to pan. Choose a camera angle or use the toolbar to play an animation, turn on auto-rotation, inspect the wireframe, toggle the floor grid or reset the view. The arrow keys step through results. Press `/` to search or `Esc` to leave the expanded view.

Choose full detail (L0), game (L1) or mobile (L2), then select **Download GLB**. The file includes the model's default materials, textures and any animation. The link button copies a URL for that object and level, such as [the game version of the gramophone](https://henry-luo.github.io/polyinterior/#gramophone/1).

## Use the assets

- [catalog.json](catalog.json) lists the first 1,001 entries of the Homer Interior inventory in order, starting with the [bow-back spindle chair](https://henry-luo.github.io/polyinterior/#bow-back) and ending with the [analog wristwatch with a leather strap](https://henry-luo.github.io/polyinterior/#dress-watch).
- GLBs use +Y up, +Z forward and the object's low point as the placement height. Raise wall and ceiling pieces to the desired elevation. The viewer reports width × height × depth in centimetres from the inventory bounds.
- In this repository, `models/<id>.lod<level>.glb` files reference shared PNG maps in the same folder. Keep them together. The byte counts in the catalog describe those source GLBs. [SHA256SUMS](SHA256SUMS) covers the catalog, models, textures, thumbnails and studio shadows.
- The [release archive](https://github.com/henry-luo/polyinterior/releases/latest) contains 3,003 standalone GLBs grouped by detail level. With Zstandard installed, unpack it with `zstd -dc polyinterior-v1.0.1.tar.zst | tar -xf -`. Allow about 6 GB for the extracted files.

To embed the textures locally, run the exporter from the project folder with Node.js 22 or later. It requires no installed packages. It writes to `exports/` by default.

```sh
node tools/export.mjs bow-back 0
node tools/export.mjs all 2 exports/mobile
```

## Run the viewer locally

Serve this folder over HTTP and open [localhost:8000](http://localhost:8000/). The site includes its browser dependencies. The interactive viewer needs WebGL 2. Downloads also work with static previews when WebGL is unavailable.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

For development, run the following in a second terminal with Node.js and Chrome installed.

```sh
npm ci
npm run build
npm test
npm run test:browser
```

The build bundles [src/viewer.js](src/viewer.js) as `viewer.min.js`. The asset test checks the inventory and validates all standalone exports with the Khronos glTF Validator. The browser test exercises desktop and mobile layouts in headless Chrome. Set `BASE_URL` to test another deployment.

Maintainers with a Homer checkout can regenerate the asset pack with `python3 tools/import.py /path/to/Homer` using Python 3 and cwebp. The import verifies the original GLB hashes, copies only the referenced maps, and extracts one three-quarter view from each studio sheet. Build the standalone archive with `./tools/release.sh` using Node.js, tar, shasum and zstd.

## Credits and license

Henry Luo releases the original Homer Interior models, textures, renders and Polyinterior code under the [MIT License](LICENSE). Include the copyright and license notice when redistributing the assets. The models are original interpretations of real objects. Reference photographs and third-party product artwork are excluded. The viewer includes [three.js](https://threejs.org/) under its [MIT license](THREE-LICENSE.txt).
