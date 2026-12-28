const list = document.getElementById('tasks');
const tasks = JSON.parse(localStorage.getItem('tasks') || '[]');

function render() {
  list.replaceChildren(
    ...tasks.map((task, i) => {
      const li = document.createElement('li');
      li.textContent = task.title;
      li.classList.toggle('done', task.done);
      li.addEventListener('click', () => {
        tasks[i].done = !tasks[i].done;
        save();
      });
      return li;
    }),
  );
}

function save() {
  localStorage.setItem('tasks', JSON.stringify(tasks));
  render();
}

document.getElementById('add').addEventListener('click', () => {
  const title = prompt('New task');
  if (title) {
    tasks.push({ title, done: false });
    save();
  }
});

render();
