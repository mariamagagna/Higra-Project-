package higra.api.com.higra.web;

import java.security.MessageDigest;
import java.nio.file.Path;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class HigraWebTests {

    @TempDir static Path registryDirectory;

    @DynamicPropertySource
    static void useTemporaryRegistry(DynamicPropertyRegistry properties) {
        properties.add("higra.registry", registryDirectory::toString);
    }

    @Autowired
    private MockMvc mvc;

    @Test
    void servesDashboardAndItsStyles() throws Exception {
        mvc.perform(get("/"))
                .andExpect(status().isOk())
                .andExpect(forwardedUrl("index.html"));
        mvc.perform(get("/index.html"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("Higra")))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("Content-Security-Policy",
                        org.hamcrest.Matchers.containsString("script-src 'self'")));
        mvc.perform(get("/style.css"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith("text/css"));
    }

    @Test
    void servesAllBrowserModulesWithAnExecutableMediaType() throws Exception {
        for (String module : new String[] { "app.mjs", "analysis.mjs", "report.mjs", "home.js" }) {
            mvc.perform(get("/" + module))
                    .andExpect(status().isOk())
                    .andExpect(content().contentTypeCompatibleWith("text/javascript"));
        }
    }

    @Test
    void catalogAndDetailUseTheSameEquipmentIds() throws Exception {
        mvc.perform(get("/api/equipment"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(4))
                .andExpect(jsonPath("$[0].id").value("anfibia"));
        for (String id : new String[] { "anfibia", "submersa", "aerador", "tga" }) {
            mvc.perform(get("/api/equipment/" + id))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(id))
                    .andExpect(jsonPath("$.historyNote").value(
                        org.hamcrest.Matchers.containsString("compartilhado")));
            mvc.perform(get("/assets/" + id + ".svg")).andExpect(status().isOk());
        }
        mvc.perform(get("/api/equipment/inexistente")).andExpect(status().isNotFound());
        mvc.perform(get("/equipamento.html?bomba=submersa"))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("equipmentSelect")));
    }

    @Test
    void replayPreservesEveryByteOfTheSuppliedDataset() throws Exception {
        byte[] expected = new ClassPathResource("data/dados.json").getContentAsByteArray();
        assertThat(java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(expected)))
                .isEqualTo("d964ff611adf140ab9fd3c5f81e16f1fff3075a994ba029ba6b21a3cfeb8822b");
        mvc.perform(get("/api/replay"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().bytes(expected))
                .andExpect(header().string("Cache-Control", "no-store"));
    }

    @Test
    void supportsHeadAndRejectsWritesToReplay() throws Exception {
        mvc.perform(head("/api/replay")).andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON));
        mvc.perform(post("/api/replay")).andExpect(status().isMethodNotAllowed());
    }

    @Test
    void doesNotExposeInternalDataOrJavaSourcesAsStaticFiles() throws Exception {
        for (String path : new String[] { "/dados.json", "/data/dados.json", "/HigraServer.java",
                "/HigraServer.class", "/application.properties", "/api/inexistente" }) {
            mvc.perform(get(path)).andExpect(status().isNotFound());
        }
    }
}
