var assert = chai.assert;

// Tiles with a `globalCenter` (TAN studies) are drawn relative to it, to keep
// precision when zoomed in. Draw a small marker that way with the real shaders
// and check that it lands where the camera says that point of the sky is.
describe('Tiles drawn relative to a center', function () {
  var SIZE = 512;
  var HALF_WIDTH = 4; // of the marker, in pixels
  var gl = null;

  var center = wwtlib.Vector3d.create(1, 0, 0);

  // A point on the plane that touches the unit sphere at `center`, given the
  // angles from there.
  function onTangentPlane(degreesUp, degreesAcross) {
    var rad = Math.PI / 180;
    return wwtlib.Vector3d.create(1, Math.tan(degreesUp * rad), Math.tan(degreesAcross * rad));
  }

  function makeContext(eye, target, fovDegrees, near, far) {
    var rc = new wwtlib.RenderContext();
    rc.gl = gl;
    rc.width = rc.height = SIZE;
    rc.space = true;
    rc.lighting = false;
    rc.set_world(wwtlib.Matrix3d.get_identity());
    rc.set_view(wwtlib.Matrix3d.lookAtLH(eye, target, wwtlib.Vector3d.create(0, 0, 1)));
    rc.set_projection(wwtlib.Matrix3d.perspectiveFovLH(fovDegrees * Math.PI / 180, 1, near, far));
    return rc;
  }

  // As RenderContext.setupMatricesSpace3d: the camera is at the center of the
  // sphere.
  function makeSkyContext(target, fovDegrees) {
    return makeContext(wwtlib.Vector3d.create(0, 0, 0), target, fovDegrees, 0.1, -2);
  }

  function expectedPixel(rc, point) {
    return wwtlib.WWTControl.prototype.transformWorldPointToPickSpace.call({ renderContext: rc }, point, SIZE, SIZE);
  }

  function makeTexture(internalFormat, format, type, data) {
    var texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 1, 1, 0, format, type, data);
    return texture;
  }

  function useTileShader(rc, vertexBuffer, tileCenter) {
    var white = makeTexture(gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    wwtlib.TileShader.use(rc, vertexBuffer, null, white, 1, false, tileCenter);
  }

  function useFitsShader(rc, vertexBuffer, tileCenter) {
    var one = makeTexture(gl.R32F, gl.RED, gl.FLOAT, new Float32Array([1]));
    wwtlib.FitsShader.min = 0;
    wwtlib.FitsShader.max = 1;
    wwtlib.FitsShader.use(rc, vertexBuffer, null, one, 1, false, tileCenter);
  }

  // Draw the marker at `point`; return the middle of the pixels it covers.
  function drawnPixel(rc, useShader, point, tileCenter, halfWidth) {
    var h = halfWidth;
    var vertices = [];
    [[-h, -h], [h, -h], [-h, h], [h, h]].forEach(function (offset) {
      vertices.push(
        point.x - tileCenter.x,
        point.y - tileCenter.y + offset[0],
        point.z - tileCenter.z + offset[1],
        0.5, 0.5);
    });
    var vertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);

    gl.viewport(0, 0, SIZE, SIZE);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    useShader(rc, vertexBuffer, tileCenter);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assert.equal(gl.getError(), gl.NO_ERROR);

    var pixels = new Uint8Array(4 * SIZE * SIZE);
    gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    var count = 0, sumX = 0, sumY = 0;
    for (var row = 0; row < SIZE; row++) {
      for (var col = 0; col < SIZE; col++) {
        if (pixels[4 * (row * SIZE + col)] > 127) {
          count++;
          sumX += col + 0.5;
          sumY += SIZE - (row + 0.5); // WebGL's rows go up, the screen's go down
        }
      }
    }
    assert.isAbove(count, 0, 'the marker is on screen');
    return { x: sumX / count, y: sumY / count };
  }

  function check(rc, useShader, point, tileCenter, unitsPerPixel) {
    var expected = expectedPixel(rc, point);
    var drawn = drawnPixel(rc, useShader, point, tileCenter, HALF_WIDTH * unitsPerPixel);
    // `expected` is rounded to a whole pixel.
    assert.closeTo(drawn.x, expected.x, 1, 'x');
    assert.closeTo(drawn.y, expected.y, 1, 'y');
  }

  before(function () {
    var canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
    if (gl == null) {
      this.skip();
    }
    wwtlib.TileShader.initialized = false;
    wwtlib.FitsShader.initialized = false;
  });

  after(function () {
    wwtlib.TileShader.initialized = false;
    wwtlib.FitsShader.initialized = false;
  });

  [['TileShader', useTileShader], ['FitsShader', useFitsShader]].forEach(function (entry) {
    var name = entry[0];
    var useShader = entry[1];

    [0, 1, 5.9, 20, 60].forEach(function (degrees) {
      it(name + ' is exact in the sky, looking ' + degrees + ' degrees from the center', function () {
        // Half a degree across the screen, or 3.5 arcsec per pixel, with the
        // point away from the middle of it.
        var fov = 0.5;
        var point = onTangentPlane(degrees, 0.1);
        var rc = makeSkyContext(onTangentPlane(degrees + 0.1, 0), fov);
        check(rc, useShader, point, center, (fov * Math.PI / 180) / SIZE * point.length());
      });
    });

    it(name + ' is exact close to the surface of a planet', function () {
      // 1% of a radius above a point 2 degrees from the center.
      var point = onTangentPlane(2, 0.05);
      var target = onTangentPlane(2.02, 0);
      var eye = wwtlib.Vector3d.create(target.x + 0.01, target.y, target.z);
      var rc = makeContext(eye, target, 45, 0.0005, 1);
      check(rc, useShader, point, center, 0.01 * 2 * Math.tan(Math.PI / 8) / SIZE);
    });

    it(name + ' is exact for tiles without a center', function () {
      var point = onTangentPlane(5.9, 0.1);
      var rc = makeSkyContext(onTangentPlane(6, 0), 0.5);
      check(rc, useShader, point, wwtlib.Vector3d.create(0, 0, 0), (0.5 * Math.PI / 180) / SIZE * point.length());
    });
  });
});
