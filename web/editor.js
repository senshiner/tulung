// Zoom pratinjau bersama untuk tool Editing: Fit / 100%.
// Panggung dikenali dari kelas yang sudah ada, tanpa mengubah alur tool.
(function () {
  var stages = document.querySelectorAll(
    '.canvas, .preview, .preview-box, .stage-wrap');
  stages.forEach(function (stage) {
    var bar = document.createElement('div');
    bar.className = 'stage-tools';
    bar.innerHTML =
      '<span class="spacer"></span>' +
      '<button type="button" class="zoom-btn" aria-pressed="true">Fit</button>' +
      '<button type="button" class="zoom-btn" aria-pressed="false">100%</button>';
    stage.parentNode.insertBefore(bar, stage);
    var btns = bar.querySelectorAll('.zoom-btn');
    btns[0].addEventListener('click', function () {
      stage.classList.remove('zoomed');
      btns[0].setAttribute('aria-pressed', 'true');
      btns[1].setAttribute('aria-pressed', 'false');
    });
    btns[1].addEventListener('click', function () {
      stage.classList.add('zoomed');
      btns[0].setAttribute('aria-pressed', 'false');
      btns[1].setAttribute('aria-pressed', 'true');
    });
  });
})();
