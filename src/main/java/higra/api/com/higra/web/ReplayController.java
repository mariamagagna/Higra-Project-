package higra.api.com.higra.web;

import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Entrega a base original tanto no desenvolvimento quanto no JAR executável. */
@RestController
@RequestMapping("/api")
public class ReplayController {

    private final Resource dataset = new ClassPathResource("data/dados.json");

    @GetMapping(value = "/replay", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Resource> replay() {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .contentType(MediaType.APPLICATION_JSON)
                .body(dataset);
    }
}
